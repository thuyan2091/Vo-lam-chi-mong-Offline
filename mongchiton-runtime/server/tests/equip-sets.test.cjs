// Equipment wave: the C261 wear rule (client Ut()), bows/flutes through weapon.use, the S1214
// combination effects, the LOCAL level 80-120 shop rows and the admin tier sets.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const createInventory = require('../src/gameplay/inventory.cjs');
const equipSets = require('../src/gameplay/equip-sets.cjs');
const upgrade = require('../src/gameplay/equip-upgrade.cjs');
const publisher = require('../src/data/publisher.cjs');

const defById = new Map(createInventory.itemDefinitions.map(d => [d.id, d]));
const present = publisher.present;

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
const role = (extra, slots) => ({ id: 1, level: 10, party: 1, sex: 0, ...extra, inventory: { pages: 1, slots, cooldown: 0, originalCatalogVersion: 2 } });
const worn = (r, id) => r.inventory.slots.find(it => it.id === id)?.slot;

test('fits() is the client Ut(): level, sect, and the no-sect gender fallback', () => {
  const { fits } = createInventory;
  assert.equal(fits({ limitGrade: 80, party: 0 }, { level: 79 }), false);
  assert.equal(fits({ limitGrade: 80, party: 0 }, { level: 80 }), true);
  assert.equal(fits({ limitGrade: 1, party: 2 }, { level: 9, party: 1 }), false);
  assert.equal(fits({ limitGrade: 1, party: 2 }, { level: 9, party: 2 }), true);
  // No sect yet: parties 1/2/6/7/8 fit sex !== 1, the others fit sex 1.
  assert.equal(fits({ party: 1 }, { level: 1, party: 0, sex: 0 }), true);
  assert.equal(fits({ party: 1 }, { level: 1, party: 0, sex: 1 }), false);
  assert.equal(fits({ party: 3 }, { level: 1, party: 0, sex: 1 }), true);
  assert.equal(createInventory.bodyPosition(0), false);
  assert.equal(createInventory.bodyPosition(20), false);
  assert.equal(createInventory.bodyPosition(13), true);
  assert.equal(createInventory.bodyPosition(21), false);
});

test('C261 equip refuses position 0, too high a level and another sect; VIP p13 and normal gear still wear', () => {
  const medal = createInventory.itemDefinitions.find(d => d.kind === 2 && d.position === 0);
  const r = role({ level: 10, party: 1 }, [
    { slot: 100, id: medal.id, count: 1 }, { slot: 101, id: 113999, count: 1 }, { slot: 102, id: 900101, count: 1 },
  ]);
  const h = harness(r);
  h.equip(100); assert.equal(worn(r, medal.id), 100, 'a position-0 item is not equipment');
  assert.deepEqual(h.notices(), ['Vật phẩm này không phải trang bị']);
  h.equip(101); assert.equal(worn(r, 113999), 13, 'VIP Chí Tôn Bảo Phù wears into 13 (特殊)');
  h.equip(102); assert.equal(worn(r, 900101), 1);
  if (present) {
    r.inventory.slots.push({ slot: 103, id: 101511, count: 1 }, { slot: 104, id: 101121, count: 1 });
    h.equip(103);
    assert.equal(worn(r, 101511), 103, 'a cấp 80 weapon stays in the bag at level 10');
    assert.equal(h.notices().at(-1), 'Trang bị này chỉ dùng cho cấp 80 trở lên.');
    h.equip(104);
    assert.equal(worn(r, 101121), 104, 'a Toàn Chân weapon does not fit a Thiếu Lâm');
    assert.equal(h.notices().at(-1), 'Trang bị này không hợp môn phái hoặc giới tính của nhân vật.', 'refused with a (LOCAL) reason, not silently');
    r.party = 2; h.equip(104); assert.equal(worn(r, 101121), 1);
  }
});

test('a bow equipped from the bag goes to the weapon panel (weapon.use), never into slot 19', () => {
  const used = [];
  const r = role({ level: 70 }, [{ slot: 100, id: 114101, count: 1 }, { slot: 101, id: 900102, count: 1 }]);
  const h = harness(r, { useWeapon: (ws, item) => { if (![114101].includes(item.id)) return false; used.push(item.id); item.count--; return true; } });
  assert.equal(defById.get(114101).position, 19, 'the original S240 puts bows at 19');
  h.equip(100);
  assert.deepEqual(used, [114101]);
  assert.equal(r.inventory.slots.some(it => it.id === 114101), false, 'consumed, not worn');
  h.equip(101); assert.equal(worn(r, 900102), 3, 'other gear is not routed to the weapon panel');
});

test('S1214 counts: 12 same-level, full-star, full-inlay, full-innate pieces in slots 1-12', () => {
  const ids = [900101, 900102, 900103];          // positions 1, 3, 9 (local starter gear, limitGrade unset)
  const full = { stars: Array(upgrade.cfg.strengthen.maxLevel).fill(1), innate: upgrade.cfg.innate.maxLevel, gems: Array(5).fill({ id: 6501, type: 1, val: 1 }) };
  const r = role({}, ids.map(id => ({ slot: defById.get(id).position, id, count: 1, ...full })));
  assert.deepEqual(equipSets.counts(r), [3, 0, 3, 3, 3]);
  // A piece in the wrong slot or a low-tier gem does not count.
  r.inventory.slots[0].gems = Array(5).fill({ id: 6101, type: 1, val: 1 });
  r.inventory.slots.push({ slot: 105, id: 900102, count: 1, ...full });
  assert.deepEqual(equipSets.counts(r), [3, 0, 3, 2, 3]);
  // Purple: the instance colour byte (tooltip scale, 4 = purple).
  r.inventory.slots[1].quality = 4;
  assert.equal(equipSets.counts(r)[1], 1);
});

test('S1214 effects apply only at 12 and follow the client parameters', () => {
  assert.deepEqual(equipSets.percents([11, 11, 11, 11, 11]), { atk: 0, def: 0, crit: 0, dodge: 0, hp: 0, mp: 0, pp: 0 });
  assert.deepEqual(equipSets.percents([12, 0, 0, 0, 0]), { atk: 0, def: 0, crit: 0, dodge: 5, hp: 0, mp: 0, pp: 5 });
  assert.deepEqual(equipSets.percents([0, 12, 12, 12, 0]), { atk: 5, def: 5, crit: 5, dodge: 0, hp: 5, mp: 5, pp: 0 });
  assert.deepEqual(equipSets.percents([0, 0, 0, 0, 12]), { atk: 5, def: 5, crit: 5, dodge: 5, hp: 10, mp: 5, pp: 5 });
});

test('S1214 is pushed once the scene is ready and again only when a count changes', () => {
  const sent = [];
  const m = equipSets({ send: (ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ id, b: w.bytes() }); } });
  const r = role({}, []);
  const ws = { ready: false, role: r };
  m.sync(ws); assert.equal(sent.length, 0, 'nothing before the scene is ready');
  ws.ready = true; m.sync(ws); assert.equal(sent.length, 0, 'all zero: the client already shows 0/12');
  r.inventory.slots.push({ slot: 1, id: 900101, count: 1 });
  m.sync(ws); m.sync(ws);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, 1214);
  assert.deepEqual([...sent[0].b], [5, 1, 0, 0, 0, 0]);
});

test('stats(): worn base crit/dodge/mp/sp reach the sheet, and a full 12-piece set raises the final stats', () => {
  const { World } = require('../src/world/world.cjs');
  const packets = [], world = new World({ enter() {}, leave() {} });
  const ws = { ready: true, role: { id: 7, party: 1, level: 60, head: 10, scene: 20001, x: 90, y: 94, known: {}, inventory: { pages: 1, slots: [], cooldown: 0 } } };
  const g = require('../src/gameplay/gameplay.cjs')({ send: (p, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); }, world, clients: new Set([ws]), save() {} });
  try {
    g.init(ws.role);
    const crit = () => { g.sheet(ws); return packets.filter(p => p.id === 380).at(-1).b.readInt32BE(42); };
    const before = crit();
    ws.role.inventory.slots.push({ slot: 7, id: 107301, count: 1 });   // Danh vọng piece with crit 120
    assert.equal(crit() - before, defById.get(107301).crit);
  } finally { g.effects.close(); g.jump.close(); }
  assert.deepEqual(equipSets.apply({ inventory: { slots: [] } }, { hp: 1, atk: 1 }), { hp: 1, atk: 1 }, 'no set, no change');
  const fake = { inventory: { slots: [] } };
  const defs = new Map(Array.from({ length: 12 }, (_, i) => [i + 1, { id: i + 1, kind: 2, position: i + 1, limitGrade: 40 }]));
  for (let i = 1; i <= 12; i++) fake.inventory.slots.push({ slot: i, id: i, count: 1 });
  const out = equipSets.apply(fake, { hp: 1000, mp: 100, pp: 100, atk: 100, def: 100, crit: 100, dodge: 100 }, { defs, quality: () => 0 });
  assert.deepEqual(out, { hp: 1000, mp: 100, pp: 105, atk: 100, def: 100, crit: 100, dodge: 105 });
});

test('LOCAL shop rows put the level 80/100/120 base gear on sale in Tương Dương', { skip: !present }, () => {
  const { shops, localShops } = require('../src/data/shops.cjs');
  const local = localShops['20002'];
  assert.equal(local.length, 84);
  for (const id of local) { const d = defById.get(id); assert.ok(d && d.kind === 2 && [80, 100, 120].includes(d.limitGrade) && d.buyPrice > 0, `${id}`); }
  const merged = shops.get(20002), original = publisher.shops.get(20002);
  assert.deepEqual(merged.slice(0, original.length), original, 'the publisher list comes first, unchanged');
  assert.ok(local.every(id => merged.includes(id)));
  assert.equal(publisher.shops.get(20002).includes(101511), false, 'the publisher data itself is untouched');
});

test('admin tier sets wear the character\'s own sect pieces with their preset forge state', { skip: !present }, () => {
  const { ACTIONS, gearSets } = require('../src/admin/actions.cjs');
  for (const tier of [1, 20, 40, 60, 80, 100, 120]) assert.equal(gearSets.get(`tier-${tier}`).rows.length, 12, `tier ${tier}`);
  const r = role({ party: 2, level: 1 }, []);
  r.inventory.pages = 2;
  ACTIONS['gear-set'].run(r, { set: 'tier-80' }, {});
  const weapon = r.inventory.slots.find(it => it.slot === 1);
  assert.equal(defById.get(weapon.id).party, 2, 'a Toàn Chân character gets the Toàn Chân weapon');
  assert.equal(r.inventory.slots.filter(it => it.slot >= 1 && it.slot <= 12).length, 12);
  const starter = role({ party: 1 }, []);
  ACTIONS['gear-set'].run(starter, { set: 'tier-1' }, {});
  assert.deepEqual(starter.inventory.slots.find(it => it.slot === 1).stars, defById.get(101111).presetStars, 'presetTail applied');
  assert.deepEqual(gearSets.get('jade').rows.map(d => d.id), [60800, 60801], 'the strongest wedding jades');
  assert.ok(gearSets.get('prestige').rows.every(d => d.position >= 1 && d.position <= 12));
});
