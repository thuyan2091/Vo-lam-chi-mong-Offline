// Đeo / Cường hóa fixes found by scanning every kind-2 definition through C261 and C701:
// huân chương (Hiên Viên Kim Ấn) and other slot-less items now say why they cannot be worn,
// placeholder trillion stats no longer break the stat sheet, position 52 thần khí wear, the
// weapon-look pick (C271/S254) works, slot-19 leftovers return to the bag and mount gear forges.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const { World } = require('../src/world/world.cjs');
const createInventory = require('../src/gameplay/inventory.cjs');
const upgrade = require('../src/gameplay/equip-upgrade.cjs');
const mounts = require('../src/gameplay/mounts.cjs');

function harness(role, deps = {}) {
  const packets = [];
  const inv = createInventory({ send: (_, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); },
    save() {}, self() {}, sheet() {}, ...deps });
  const ws = { role };
  inv.init(role);
  const equip = slot => inv.handle(ws, 261, new Writer().i16(slot).u8(1).i16(0).bytes());
  const notices = () => packets.filter(p => p.id === 112).map(p => p.b.subarray(3).toString('utf8'));
  return { inv, ws, packets, equip, notices };
}
const role = (extra, slots) => ({ id: 1, level: 200, party: 1, sex: 0, ...extra, inventory: { pages: 1, slots, cooldown: 0, originalCatalogVersion: 2 } });
const slotOf = (r, id) => r.inventory.slots.find(it => it.id === id)?.slot;

test('Hiên Viên Kim Ấn (huân chương, position 68) stays in the bag and says why', () => {
  const r = role({}, [{ slot: 100, id: 350061, count: 1 }]);
  const h = harness(r);
  h.equip(100);
  assert.equal(slotOf(r, 350061), 100);
  assert.match(h.notices().at(-1), /^Huân chương chưa có ô đeo/);
});

test('other slot-less kind-2 items (chiến kỳ, ngoại trang, thần khí 51) get a reason too', () => {
  const pick = p => createInventory.itemDefinitions.find(d => d.kind === 2 && d.position === p).id;
  const r = role({}, [{ slot: 100, id: pick(2500), count: 1 }, { slot: 101, id: pick(64), count: 1 }, { slot: 102, id: pick(51), count: 1 }]);
  const h = harness(r);
  h.equip(100); h.equip(101); h.equip(102);
  assert.deepEqual(h.notices().map(t => t.split(' ')[0] + ' ' + t.split(' ')[1]), ['Chiến kỳ', 'Ngoại trang', 'Thần khí']);
  assert.ok(r.inventory.slots.every(it => it.slot >= 100));
});

test('position 52 thần khí (Thần Khuyển) wears; mount gear via C261 stays silent', () => {
  const r = role({}, [{ slot: 100, id: 119301, count: 1 }, { slot: 101, id: 121101, count: 1 }]);
  const h = harness(r);
  h.equip(100); assert.equal(slotOf(r, 119301), 52);
  h.equip(101); assert.equal(slotOf(r, 121101), 101);
  assert.deepEqual(h.notices(), []);
});

test('a piece stuck in slot 19 returns to the bag; position 19 is no longer worn', () => {
  const r = role({}, [{ slot: 19, id: 7500141, count: 1 }, { slot: 100, id: 900001, count: 1 }]);
  const h = harness(r);
  assert.equal(slotOf(r, 7500141), 101);
  h.equip(101);
  assert.equal(slotOf(r, 7500141), 101);
  assert.equal(createInventory.bodyPosition(19), false);
  assert.equal(createInventory.bodyPosition(52), true);
});

test('C271 picks the shown weapon look among worn 17/18 and echoes S254', () => {
  const r = role({}, [{ slot: 17, id: 115101, count: 1 }, { slot: 18, id: 116101, count: 1 }]);
  const h = harness(r);
  assert.equal(h.inv.handle(h.ws, 271, new Writer().i32(116101).bytes()), true);
  assert.equal(r.weaponLook, 116101);
  assert.equal(h.packets.filter(p => p.id === 254).at(-1).b.readInt32BE(0), 116101);
  h.inv.handle(h.ws, 271, new Writer().i32(999999).bytes());
  assert.equal(r.weaponLook, 116101, 'an id that is not worn is ignored');
});

test('placeholder trillion stats (Phong Lôi Phù) wear without breaking S113', () => {
  const packets = [], world = new World({ enter() {}, leave() {} });
  const ws = { ready: true, role: { id: 1, party: 1, level: 200, head: 10, scene: 20001, x: 90, y: 94, known: {},
    inventory: { pages: 1, slots: [{ slot: 100, id: 113901, count: 1 }], cooldown: 0 } } };
  const g = require('../src/gameplay/gameplay.cjs')({ send: (_, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); }, world, clients: new Set([ws]), save() {} });
  try {
    g.init(ws.role); ws.entity = { id: 1, scene: 20001, x: 90, y: 94, peer: ws }; world.add(ws.entity);
    assert.doesNotThrow(() => g.handle(ws, 261, new Writer().i16(100).u8(1).i16(0).bytes()));
    assert.equal(slotOf(ws.role, 113901), 13);
    const s113 = packets.filter(p => p.id === 113).at(-1).b;
    assert.equal(s113.readInt32BE(26), 2_000_000_000, 'attack clamped to what an i32 carries');
  } finally { g.effects.close(); g.jump.close(); }
});

test('mount gear (21-24) can be forged, and its stars count on the mount', () => {
  assert.equal(upgrade.forgeable({ id: 121101 }), true);
  assert.equal(upgrade.wearable({ id: 121101 }), false, 'still not body gear');
  const packets = [], r = role({ copper: 1e9 }, [{ slot: 100, id: 121101, count: 1 }, { slot: 101, id: 1004, count: 99 }]);
  const up = upgrade({ send: (_, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); }, save() {}, random: () => 0 });
  up.handle({ ready: true, role: r }, 701, new Writer().i16(100).i32(1004).u8(0).bytes());
  assert.equal(upgrade.starLevel(r.inventory.slots.find(it => it.id === 121101)), 1);
  assert.ok(packets.some(p => p.id === 722 && p.b[1] === 1), 'S722 success');
  const plain = mounts.bonuses({ mounts: { list: [{ id: 1, horseId: 1, gear: [{ slot: 21, id: 121101, count: 1 }] }], rideId: 1 } });
  const forged = mounts.bonuses({ mounts: { list: [{ id: 1, horseId: 1, gear: [{ slot: 21, id: 121101, count: 1, stars: Array(5).fill(1) }] }], rideId: 1 } });
  assert.ok(forged[4] > plain[4], 'forged mount gear adds its base stat (defence for a saddle)');
});
