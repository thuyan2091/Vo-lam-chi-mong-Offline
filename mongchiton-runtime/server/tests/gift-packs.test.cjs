const { test } = require('node:test'), assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const giftPacks = require('../src/gameplay/gift-packs.cjs');
const { itemDefinitions: defs } = require('../src/gameplay/inventory.cjs');

const byId = new Map(defs.map(d => [d.id, d]));
const packs = giftPacks.create({ defs, rng: () => 0 });
const contents = id => packs.contents(byId.get(id));
const ids = pack => pack.items.map(it => [it.id, it.min]);

function setup(level = 60, gainExp) {
  const packets = [], exp = [];
  const ws = { ready: true, entity: {}, role: { scene: 20001, x: 45, y: 96, level, copper: 0, combat: {}, wallet: { gold: 0, locked: 0 } } };
  const inv = require('../src/gameplay/inventory.cjs')({
    send: (_, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); },
    save() {}, self() {}, sheet() {},
    gainExp: gainExp || ((_, n) => { exp.push(n); return 0; }),
  });
  inv.init(ws.role);
  ws.role.inventory.slots = [];
  const use = (slot, count = 1) => {
    const it = ws.role.inventory.slots.find(v => v.slot === slot);
    const w = new Writer(); w.i32(it.id).i16(slot).i32(count); inv.handle(ws, 260, w.bytes());
  };
  const put = (id, count, slot) => ws.role.inventory.slots.push({ slot, id, count });
  const count = id => ws.role.inventory.slots.filter(v => v.id === id && v.slot >= 100).reduce((n, v) => n + v.count, 0);
  const notices = () => packets.filter(p => p.id === 112).map(p => p.b.toString('utf8'));
  return { ws, inv, use, put, count, notices, exp };
}

test('pack contents are read from the original item description', () => {
  // "A. Long Thú Cân*128(khóa)\nB. Hộp Kinh Nghiệm Loại 5*8(khóa)"
  const bow = contents(7341);
  assert.equal(bow.mode, 'all');
  assert.deepEqual(bow.items.map(it => [it.name, it.min]), [['Long Thú Cân', 128], ['Hộp Kinh Nghiệm Loại 5', 8]]);
  // "[Bùa Bế Quan]*5", "[Hồng Ngọc loại 1]*30" → "Hồng Ngọc (loại 1)"
  assert.deepEqual(contents(7007).items.map(it => [it.name, it.min]), [['Bùa Bế Quan', 5]]);
  assert.deepEqual(contents(7013).items.map(it => [it.name, it.min]), [['Hồng Ngọc (loại 1)', 30]]);
  // Labels without newlines: "gồm:A. Hồng Đỏ (Khóa) x2B. Mảnh Li Hợp Quyết x2 - …C. Kinh Nghiệm Đơn x2 (Khóa) x3…"
  assert.ok(contents(7020).items.some(it => it.name === 'Kinh Nghiệm Đơn x2' && it.min === 3));
  // Ranged random: "ngẫu nhiên nhận được 3-5 [Bồ Đề Đơn]"
  const bode = contents(7483);
  assert.equal(bode.mode, 'random');
  assert.deepEqual([bode.items[0].min, bode.items[0].max], [3, 5]);
  // Choose-one list: "<br>Tinh Linh Hỗn Nguyên Đỉnh<br>…"
  assert.equal(contents(735929).mode, 'pick');
  assert.ok(contents(735929).items.length >= 5);
  // Currency packs.
  assert.equal(contents(7372).gold, 8888);
  assert.equal(contents(7413).locked, 1000);
});

test('a pack never contains itself and only resolves real catalog ids', () => {
  for (const d of defs) {
    const p = packs.contents(d);
    if (!p) continue;
    for (const it of p.items) {
      assert.notEqual(it.id, d.id, d.name);
      assert.ok(byId.has(it.id), `${d.name} → ${it.id}`);
      assert.ok(it.min >= 1 && it.max >= it.min, d.name);
    }
  }
});

test('packs without listed contents stay unopened', () => {
  assert.equal(contents(7100), null); // "Túi Quà Cấp 5": text names nothing
  assert.equal(contents(3001), null); // "Rương Tứ Linh": random rare items, no list
});

test('opening Túi Bộ Cung Tiễn grants its contents and consumes one pack', () => {
  const s = setup();
  s.put(7341, 2, 100);
  s.use(100);
  assert.equal(s.count(7341), 1);
  assert.equal(s.count(contents(7341).items[0].id), 128);
  assert.equal(s.count(2039), 8);
  assert.match(s.notices().at(-1), /Long Thú Cân x128/);
});

test('a full bag refuses the open without consuming or half-granting', () => {
  const s = setup();
  const pages = s.ws.role.inventory.pages;
  for (let i = 0; i < pages * 30; i++) s.put(900031, 1, 100 + i);
  const slot = 100; s.ws.role.inventory.slots.find(v => v.slot === slot).id = 7341;
  s.use(slot);
  assert.equal(s.count(7341), 1);
  assert.equal(s.count(2039), 0);
  assert.match(s.notices().at(-1), /không đủ chỗ/);
});

test('currency packs credit the wallet', () => {
  const s = setup();
  s.put(7413, 1, 100);
  s.use(100);
  assert.equal(s.ws.role.wallet.locked, 1000);
  assert.equal(s.count(7413), 0);
});

test('EXP boxes grant drugValue experience per box and respect their level gate', () => {
  const s = setup(60);
  s.put(2039, 3, 100);
  s.use(100, 2);
  assert.deepEqual(s.exp, [120000000]);
  assert.equal(s.count(2039), 1);
  const low = setup(10);
  low.put(2039, 1, 100);
  low.use(100);
  assert.deepEqual(low.exp, []);
  assert.equal(low.count(2039), 1);
  assert.match(low.notices().at(-1), /cấp 50/);
});

test('a pack the server cannot read says so instead of doing nothing', () => {
  const s = setup();
  s.put(7100, 1, 100);
  s.use(100);
  assert.equal(s.count(7100), 1);
  assert.match(s.notices().at(-1), /chưa có dữ liệu/);
});
