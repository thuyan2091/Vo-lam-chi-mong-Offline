// GM tool (server/src/admin/gm.cjs): validation, bag-then-mail delivery, souls, targets, chat
// commands and the offline script's parser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const gm = require('../src/admin/gm.cjs');
const { ACTIONS, AdminError } = require('../src/admin/actions.cjs');
const { parse, giveAll } = require('../scripts/gm-give.cjs');

const role = (extra = {}) => ({ id: 1, name: 'A', account: 'acc', copper: 0, wallet: { gold: 0, locked: 0 },
  inventory: { pages: 1, slots: [] }, ...extra });
// One stack per call; refuses past the bag size (pages*30).
const grant = (r, id, count) => {
  for (let slot = 100; slot < 100 + r.inventory.pages * 30; slot++)
    if (!r.inventory.slots.some((it) => it.slot === slot)) { r.inventory.slots.push({ slot, id, count }); return true; }
  return false;
};
const soulMod = require('../src/gameplay/chien-hon.cjs')({ send: () => {} });
function ctx() {
  const mails = [];
  return { mails, grant, soul: (r, id, lv) => soulMod.grant(r, id, lv), mail: (r, o) => mails.push({ to: r.name, ...o }) };
}

test('spec validates ids, counts, souls and needs something to send', () => {
  assert.throws(() => gm.spec({}), /Chưa chọn/);
  assert.throws(() => gm.spec({ items: [{ id: 999999999 }] }), /danh mục/);
  assert.throws(() => gm.spec({ items: [{ id: 900001, count: 0 }] }), gm.GmError);
  assert.throws(() => gm.spec({ souls: [{ id: 320001 }] }), /không phải chiến hồn/);
  assert.throws(() => gm.spec({ copper: -5 }), gm.GmError);
  const s = gm.spec({ items: [{ id: 900001, count: '5' }], copper: '100' });
  assert.deepEqual(s.items, [{ id: 900001, count: 5 }]);
  assert.equal(s.copper, 100);
  assert.equal(s.mode, 'bag');
});

test('bag mode fills the bag and mails what does not fit', () => {
  const r = role(), c = ctx();
  for (let s = 100; s < 129; s++) r.inventory.slots.push({ slot: s, id: 900002, count: 99 });
  const line = gm.give(r, gm.spec({ items: [{ id: 900001, count: 3 }, { id: 2011, count: 1 }], copper: 500, gold: 7 }), c);
  assert.ok(r.inventory.slots.some((it) => it.id === 900001 && it.count === 3));
  assert.equal(c.mails.length, 1);
  assert.deepEqual(c.mails[0].items, [{ id: 2011, count: 1, bind: false }]);
  assert.equal(r.copper, 500); assert.equal(r.wallet.gold, 7);
  assert.match(line, /qua thư/);
});

test('mail mode sends money and splits more than 16 lines', () => {
  const r = role(), c = ctx();
  const ids = [900001, 900002, 2011, 2012, 900101, 900102, 900103, 900021, 900022, 900023, 900024, 1201, 1202, 1203, 1204, 1205, 1206];
  gm.give(r, gm.spec({ mode: 'mail', items: ids.map((id) => ({ id, count: 1 })), gold: 9 }), c);
  assert.equal(c.mails.length, 2);
  assert.equal(c.mails[0].items.length, 16);
  assert.equal(c.mails[0].gold, 9);
  assert.equal(r.wallet.gold, 0, 'mail mode leaves money in the mail');
  assert.equal(r.inventory.slots.length, 0);
});

test('souls go into the soul bag until it is full', () => {
  const r = role(), c = ctx();
  const line = gm.give(r, gm.spec({ souls: [{ id: 320007, level: 5, count: 20 }, { id: 320013, count: 1 }] }), c);
  assert.equal(Object.keys(r.chienhon.bag).length, 20);
  assert.equal(r.chienhon.bag[600].level, 5);
  assert.match(line, /1 chiến hồn không vào được/);
});

test('targets: role, account, online, all', () => {
  const all = [role(), role({ id: 2, name: 'B' }), role({ id: 3, name: 'C', account: 'other' })];
  assert.equal(gm.targets(all, () => false, { target: 'role', roleId: 2 })[0].name, 'B');
  assert.equal(gm.targets(all, () => false, { target: 'account', account: 'ACC' }).length, 2);
  assert.deepEqual(gm.targets(all, (r) => r.id === 3, { target: 'online' }).map((r) => r.id), [3]);
  assert.equal(gm.targets(all, () => false, { target: 'all' }).length, 3);
  assert.throws(() => gm.targets(all, () => false, { target: 'online' }), /online/);
  assert.throws(() => gm.targets(all, () => false, { target: 'account', account: 'nobody' }), gm.GmError);
});

test('admin actions: gm-give and gm-flag', () => {
  const r = role();
  ACTIONS['gm-give'].run(r, { items: [{ id: 900001, count: 2 }] }, { grant });
  assert.equal(r.inventory.slots[0].count, 2);
  assert.throws(() => ACTIONS['gm-give'].run(r, {}, { grant }), AdminError);
  ACTIONS['gm-flag'].run(r, {});
  assert.equal(r.gm, true);
  ACTIONS['gm-flag'].run(r, { on: false });
  assert.equal(r.gm, undefined);
});

test('chat commands', () => {
  assert.equal(gm.command('xin chào'), null);
  assert.match(gm.command('/gm').reply, /Lệnh GM/);
  assert.deepEqual(gm.command('/gm item 900001 5').spec.items, [{ id: 900001, count: 5 }]);
  assert.equal(gm.command('/gm dong 1000').spec.copper, 1000);
  assert.equal(gm.command('/gm hon 320007 3').spec.souls[0].level, 3);
  assert.match(gm.command('/gm item 999999999').reply, /danh mục/);
  assert.match(gm.command('/gm tim Hoa Hồng').reply, /1201/);
});

test('offline script: parse and give by mail', () => {
  const s = parse(['item:900001x3', 'soul:320007@2', 'copper:100']);
  assert.equal(s.mode, 'mail');
  const roles = [role(), role({ id: 2, name: 'B', account: 'x' })];
  const lines = giveAll(roles, 'acc', s);
  assert.equal(lines.length, 1);
  assert.equal(roles[0].mail.list.length, 1);
  assert.equal(roles[0].mail.list[0].copper, 100);
  assert.equal(roles[0].chienhon.bag[600].id, 320007);
  assert.throws(() => parse(['weird']), /không hiểu/);
});
