// Hardening ported from the slim server (repo vlcm, reports/ke-hoach-sua-loi-2026-12-03.md):
// timer/uncaught crash guard, role-create validation, session capacity 429, chat limits, CDN
// fetch guard and binary ETag caching. Voice playback and giftcode limits are unit-tested in
// voice.test.cjs and welfare.test.cjs.
const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { once } = require("node:events"),
  { WebSocket } = require("ws");

const ROOT = path.resolve(__dirname, "../..");
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = (id, body) => {
  const b = Buffer.alloc(6 + body.length);
  b.writeUInt16BE(b.length);
  b.writeInt32BE(id, 2);
  body.copy(b, 6);
  return b;
};
const chat = (channel, text) => {
  const t = Buffer.from(text);
  const b = Buffer.alloc(3 + t.length);
  b[0] = channel;
  b.writeUInt16BE(t.length, 1);
  t.copy(b, 3);
  return frame(4, b);
};

async function startServer(port, env = {}, nodeArgs = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mct-harden-"));
  const child = spawn(process.execPath, [...nodeArgs, "server/index.cjs"], {
    cwd: ROOT,
    env: {
      ...process.env, OPEN_LOGIN: "1", MYSQL_URL: "", REDIS_URL: "", OFFLINE: "", ADMIN_TOKEN: "",
      PORT: String(port), SAVE_INTERVAL_MS: "50", STATE_FILE: path.join(dir, "state.json"), CDN_MISS_LOG: path.join(dir, "misses.json"), ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 200 && !log.includes("Client local"); i++) await delay(25);
  const base = "http://127.0.0.1:" + port;
  const api = async (route, body) => {
    const res = await fetch(base + "/api/" + route, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const stop = async () => {
    if (child.exitCode === null) { const exit = once(child, "exit"); child.kill(); await exit; }
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { child, base, api, stop, log: () => log };
}

test("an uncaught exception after startup is logged and the server keeps serving", async () => {
  const boom = path.join(os.tmpdir(), "mct-harden-boom-" + process.pid + ".cjs");
  fs.writeFileSync(boom, "setTimeout(() => { throw new Error('boom from a stray callback'); }, 50);\n" +
    "setTimeout(() => Promise.reject(new Error('stray rejection')), 60);\n");
  const s = await startServer(32411, {}, ["--require", boom]);
  try {
    await delay(300);
    assert.equal(s.child.exitCode, null, "process still alive");
    assert.match(s.log(), /uncaught.*boom from a stray callback/s);
    assert.match(s.log(), /unhandled.*stray rejection/s);
    const health = await fetch(s.base + "/healthz");
    assert.equal(health.status, 200);
  } finally {
    await s.stop();
    fs.rmSync(boom, { force: true });
  }
});

test("role create rejects blank/duplicate names and out-of-range party, head, sex", async () => {
  const s = await startServer(32412);
  try {
    const { body: { token } } = await s.api("login", { account: "harden" });
    assert.ok(token);
    assert.equal((await s.api("role/create", { token, name: "   " })).status, 400);
    assert.equal((await s.api("role/create", { token })).status, 400);
    assert.equal((await s.api("role/create", { token, name: "a\u0001b" })).status, 400);
    assert.equal((await s.api("role/create", { token, name: "Ok", party: 99 })).status, 400);
    assert.equal((await s.api("role/create", { token, name: "Ok", head: 5 })).status, 400);
    assert.equal((await s.api("role/create", { token, name: "Ok", sex: 7 })).status, 400);
    const ok = await s.api("role/create", { token, name: "  Tiêu Dao  ", party: 2, head: 12 });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.role.name, "Tiêu Dao", "name trimmed");
    assert.equal(ok.body.role.party, 2);
    const dup = await s.api("role/create", { token, name: "tiêu dao" });
    assert.equal(dup.status, 409, "duplicate names are refused case-insensitively");
    assert.equal(ok.body.roles.length, 1);
  } finally {
    await s.stop();
  }
});

test("a full session store answers 429, not 500", async () => {
  const s = await startServer(32413, { SESSION_LIMIT: "2" });
  try {
    assert.equal((await s.api("login", { account: "s1" })).status, 200);
    assert.equal((await s.api("login", { account: "s2" })).status, 200);
    const third = await s.api("login", { account: "s3" });
    assert.equal(third.status, 429);
    assert.equal(third.body.ok, false);
  } finally {
    await s.stop();
  }
});

test("chat: empty text and unknown channels are dropped, a flood is rate limited per player", async () => {
  const s = await startServer(32414, { CHAT_RATE: "1", CHAT_BURST: "5" });
  const sockets = [];
  try {
    const join = async (account) => {
      const { body: { token } } = await s.api("login", { account });
      const { body: { role } } = await s.api("role/create", { token, name: account, party: 1, head: 10 });
      const ws = new WebSocket(s.base.replace("http", "ws") + "/ws");
      sockets.push(ws);
      await once(ws, "open");
      const messages = [];
      ws.on("message", (b) => messages.push(b));
      const t = Buffer.from(token), hello = Buffer.alloc(8 + t.length);
      hello.writeUInt16BE(3); hello.writeUInt16BE(t.length, 2); t.copy(hello, 4); hello.writeInt32BE(role.id, 4 + t.length);
      ws.send(frame(1, hello));
      for (let i = 0; i < 200 && !messages.some((b) => b.readInt32BE(2) === 102); i++) await delay(10);
      const ready = Buffer.alloc(4); ready.writeInt32BE(20001); ws.send(frame(2, ready));
      for (let i = 0; i < 200 && !messages.some((b) => b.readInt32BE(2) === 103); i++) await delay(10);
      return { ws, messages };
    };
    const a = await join("chatA"), b = await join("chatB");
    const heard = () => b.messages.filter((m) => m.readInt32BE(2) === 108).length;
    a.ws.send(chat(0, "   "));
    a.ws.send(chat(200, "kênh lạ"));
    a.ws.send(chat(0, "xin chào"));
    for (let i = 0; i < 200 && heard() < 1; i++) await delay(10);
    assert.equal(heard(), 1, "only the valid line is relayed");
    for (let i = 0; i < 30; i++) a.ws.send(chat(0, "spam " + i));
    await delay(400);
    assert.ok(heard() <= 6, `flood capped by the burst, got ${heard()}`);
    assert.ok(heard() >= 4, "a short burst still goes through");
  } finally {
    for (const ws of sockets) ws.terminate();
    await s.stop();
  }
});

test("CDN fallback: odd extensions are never fetched, failures are 404 not 500, binaries revalidate with 304", async () => {
  const s = await startServer(32415);
  const cdnRoot = path.join(ROOT, "client/cdn-mct.tepaylink.vn/h5");
  try {
    const odd = await fetch(s.base + "/cdn/__harden_probe__/payload.exe");
    assert.equal(odd.status, 404);
    assert.ok(!fs.existsSync(path.join(cdnRoot, "__harden_probe__")), "nothing written for a disallowed type");
    const missing = await fetch(s.base + "/cdn/__harden_probe__/missing-" + Date.now() + ".png");
    assert.equal(missing.status, 404, "a failed or empty upstream fetch is a plain 404");

    const icon = fs.readdirSync(path.join(cdnRoot, "res/data/ico_jpg")).find((f) => f.endsWith(".jpg"));
    const url = s.base + "/cdn/res/data/ico_jpg/" + icon;
    const first = await fetch(url);
    assert.equal(first.status, 200);
    const etag = first.headers.get("etag");
    assert.ok(etag, "binary has an ETag");
    assert.match(first.headers.get("cache-control"), /max-age/);
    assert.deepEqual(Buffer.from(await first.arrayBuffer()), fs.readFileSync(path.join(cdnRoot, "res/data/ico_jpg", icon)));
    const again = await fetch(url, { headers: { "if-none-match": etag } });
    assert.equal(again.status, 304);
  } finally {
    fs.rmSync(path.join(cdnRoot, "__harden_probe__"), { recursive: true, force: true });
    await s.stop();
  }
});
