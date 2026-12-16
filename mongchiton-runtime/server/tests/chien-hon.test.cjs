// Chiến hồn (mirrored build 7c1bebf98598). Pure test: every S packet is parsed exactly the way the
// client readers in chunk-IK26TID3.js (`x`, `Y`, `j`, `Q`, `F`) and main.js read it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer, validate } = require('../src/network/codec.cjs');
const make = require('../src/gameplay/chien-hon.cjs');
const rules = require('../data/chien-hon.json');
const { S, C } = make.packets;

class R {
  constructor(b) { this.b = b; this.o = 0; }
  u8() { return this.b[this.o++]; }
  i16() { const v = this.b.readInt16BE(this.o); this.o += 2; return v; }
  u16() { const v = this.b.readUInt16BE(this.o); this.o += 2; return v; }
  i32() { const v = this.b.readInt32BE(this.o); this.o += 4; return v; }
  f64() { const v = this.b.readDoubleBE(this.o); this.o += 8; return v; }
  str() { const n = this.u16(); const v = this.b.subarray(this.o, this.o + n).toString(); this.o += n; return v; }
  done() { assert.equal(this.o, this.b.length, 'body fully consumed'); }
}
const soul = (k) => ({ name: k.str(), level: k.u8(), quality: k.u8(), id: k.i32(), cur: k.i32(), max: k.i32(), devour: k.i32(), locked: k.u8() === 1, bind: k.u8() === 1, desc: k.str() });
const board = (k) => { const tid = k.i32(), id = k.i32(); k.i32(); return { tid, id, name: k.str(), level: k.u8(), quality: k.u8(), desc: k.str(), price: k.i32() }; };

function setup({ rolls = [] } = {}) {
  const sent = [];
  const send = (ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ id, body: w.bytes() }); };
  let i = 0;
  const random = () => (i < rolls.length ? rolls[i++] : 0.99);
  const defs = new Map([[101, { id: 101, limitGrade: 40, position: 1 }]]);
  const ch = make({ send, defs, random });
  const ws = { role: { id: 7, name: 'A', copper: 100000, wallet: { gold: 1000, locked: 0 }, inventory: { slots: [{ slot: 1, id: 101, count: 1 }] } } };
  return { ch, ws, sent, last: (id) => sent.filter((p) => p.id === id).at(-1) };
}
const buf = (...parts) => Buffer.concat(parts.map(([t, v]) => { const b = Buffer.alloc(t === 'u8' ? 1 : t === 'i16' ? 2 : 4); if (t === 'u8') b[0] = v & 0xff; else if (t === 'i16') b.writeInt16BE(v); else b.writeInt32BE(v); return b; }));

test('codec knows the fixed C sizes', () => {
  assert.doesNotThrow(() => validate(C.Click, Buffer.alloc(2)));
  assert.throws(() => validate(C.Click, Buffer.alloc(3)), /length/);
  assert.doesNotThrow(() => validate(C.Inlay, Buffer.alloc(4)));
});

test('catalog follows the publisher ids', () => {
  assert.equal(make.info(320001).quality, 1);
  assert.equal(make.info(320007).name, 'Tấn Công Chiến Hồn (Đỏ)');
  assert.equal(make.info(320007).attr, 1);
  assert.equal(make.info(320013).attr, 2);
  assert.equal(make.info(320065).quality, 5, 'Nội Lực (Tím) is purple');
  assert.equal(make.soulIds().length, 73);
});

test('panel, click, pick: board and bag round-trip through the client readers', () => {
  const s = setup({ rolls: [0, 0.9, 0.99, 0.0] }); // roll quality: weight index → advance roll → soul kind
  s.ch.handle(s.ws, C.PanelOpen, Buffer.alloc(0));
  let k = new R(s.last(S.Panel).body);
  assert.equal(k.i32(), 0);
  const n = k.u8(); const npcs = [];
  for (let i = 0; i < n; i++) npcs.push({ id: k.u8(), name: k.str(), tip: k.str(), state: k.u8() });
  assert.equal(npcs.length, 5); assert.equal(npcs[0].state, 1); assert.equal(npcs[1].state, 0);
  assert.equal(k.u8(), 0); k.i32(); k.done();

  // Force a white soul: rolls → quality roll lands in weight 2 (white).
  const t = setup({ rolls: [0.5, 0.1, 0.0] });
  t.ch.handle(t.ws, C.Click, buf(['u8', 1], ['u8', 0]));
  assert.equal(t.ws.role.copper, 100000 - rules.npcs[0].cost);
  k = new R(t.last(S.NewGem).body);
  const m = k.u8(); const states = []; for (let i = 0; i < m; i++) states.push({ id: k.u8(), state: k.u8() });
  k.u8(); k.str(); const g = board(k); k.done();
  assert.equal(states[1].state, 1, 'met the next NPC');
  assert.equal(g.quality, 2);
  t.ch.handle(t.ws, C.Pick, buf(['i32', -1]));
  k = new R(t.last(S.Bag).body);
  assert.equal(k.u16(), 1);
  k.i32(); assert.equal(k.i16(), 600); k.i16(); k.i16();
  const b = soul(k); k.done();
  assert.equal(b.id, g.id); assert.equal(b.max, rules.expBase * 2);
});

test('inlay adds stats and flags the piece; remove gives the soul back', () => {
  const s = setup();
  const h = (s.ws.role.chienhon = { bag: { 600: { id: 320006, level: 1, cur: 0 } } }); // Tấn công (Cam)
  s.ch.handle(s.ws, C.InlayOpen, buf(['i32', -1], ['u8', 1]));
  let k = new R(s.last(S.InlayInfo).body);
  k.u8(); assert.equal(k.i32(), -1); assert.equal(k.u8(), 1); assert.equal(k.u8(), 3, 'level-40 piece opens 3 holes');
  assert.equal(k.u8(), 0); k.done();
  s.ch.handle(s.ws, C.Inlay, buf(['u8', 1], ['u8', 255], ['i16', 600]));
  assert.equal(s.last(S.InlayResult).body[0], 1);
  assert.equal(h.bag[600], undefined);
  const atk = make.add(s.ws.role)[0];
  assert.equal(atk, rules.base[1] * rules.tierMult[4]);
  s.ch.handle(s.ws, C.InlayOpen, buf(['i32', -1], ['u8', 1]));
  k = new R(s.last(S.InlayInfo).body);
  k.u8(); k.i32(); k.u8(); k.u8(); assert.equal(k.u8(), 1);
  soul(k); assert.equal(k.u8(), 1); k.i32();
  const stats = Array.from({ length: 12 }, () => k.i32()); k.done();
  assert.equal(stats[0], atk);
  s.ch.handle(s.ws, C.InlayRemove, buf(['u8', 1], ['u8', 1], ['i16', -1]));
  assert.equal(s.last(S.RemoveResult).body[0], 1);
  assert.equal(make.add(s.ws.role)[0], 0);
  assert.ok(h.bag[600]);
});

test('same attribute twice on one piece is refused', () => {
  const s = setup();
  s.ws.role.chienhon = { bag: { 600: { id: 320006, level: 1 }, 601: { id: 320003, level: 1 } } };
  s.ch.handle(s.ws, C.Inlay, buf(['u8', 1], ['u8', 1], ['i16', 600]));
  s.ch.handle(s.ws, C.Inlay, buf(['u8', 1], ['u8', 2], ['i16', 601]));
  assert.equal(s.last(S.InlayResult).body[0], 0);
});

test('bag move devours the weaker soul and levels up', () => {
  const s = setup();
  s.ws.role.chienhon = { bag: { 600: { id: 320006, level: 1, cur: 0 }, 601: { id: 320002, level: 1, cur: 0 } } };
  s.ch.handle(s.ws, 261, buf(['i16', 601], ['u8', 7], ['i16', 600]));
  const h = s.ws.role.chienhon;
  assert.equal(h.bag[601], undefined);
  assert.equal(h.bag[600].id, 320006);
  assert.equal(h.bag[600].cur, rules.devourExp[2]);
});

test('Chiêu Hồn spends TPoint for a purple or orange soul', () => {
  const s = setup({ rolls: [0.1, 0.5] });
  s.ch.handle(s.ws, C.ChieuHon, Buffer.alloc(0));
  assert.equal(s.ws.role.wallet.gold, 1000 - rules.chieuHon.tpoint);
  assert.equal(s.ws.role.chienhon.board.length, 1);
  assert.ok(make.info(s.ws.role.chienhon.board[0].id).quality >= 5);
});
