// Chiến hồn (战魂): the soul board, the soul bag and soul inlay into worn equipment.
// Wire read out of the mirrored client, build 7c1bebf98598 (docs/PROTOCOL-CHIEN-HON.md):
//   ids `W` (S) / `z` (C), readers `x` (soul record), `Y` (bag item), `j` (inlay info), `Q` (board
//   soul), `F` (shop row), bag constants V/C/X/f in chunk-IK26TID3.js; the board, shop and socket
//   wiring (`a97({name:"chienhon"})`) in main.js. The bag move rides the generic item Move C261
//   with bag type 7 (`agx.Move`: i16 from · u8 7 · i16 to).
// SOURCED: soul ids/names 320001-320073 (publisher goods, kind 48), attribute codes, quality colours,
// board/bag sizes and every refusal text (volamcm notice table, id in the comment).
// LOCAL: all numbers in server/data/chien-hon.json (odds, costs, stats, exp curve, prices).
const rules = require('../../data/chien-hon.json');
const goods = require('../../../resolved-data/publisher/goods.json');

const S = { Bag: 2780, BagItem: 2781, BagRemove: 2782, InlayInfo: 2783, InlayResult: 2784, MoveResult: 2785,
  RemoveResult: 2786, Panel: 2800, Pick: 2801, Sell: 2802, NewGem: 2803, PointCopper: 2804, ShopList: 2805,
  GemToStone: 2806, StoneToGem: 2807 };
const C = { DevourAll: 2790, Lock: 2791, InlayOpen: 2792, Inlay: 2793, InlayMove: 2794, InlayRemove: 2795,
  PanelOpen: 2810, Pick: 2811, Sell: 2812, Click: 2813, Auto: 2814, ExchangePoint: 2815, ChieuHon: 2816,
  OrangeCard: 2817, ShopList: 2818, GemToStone: 2819, StoneToGem: 2820 };
const SIZES = { [C.DevourAll]: 2, [C.Lock]: 3, [C.InlayOpen]: 5, [C.Inlay]: 4, [C.InlayMove]: 3, [C.InlayRemove]: 4,
  [C.PanelOpen]: 0, [C.Pick]: 4, [C.Sell]: 4, [C.Click]: 2, [C.Auto]: 1, [C.ExchangePoint]: 0, [C.ChieuHon]: 0,
  [C.OrangeCard]: 0, [C.GemToStone]: 8, [C.StoneToGem]: 4 }; // ShopList is 4 or 8, checked here
const BAG_TYPE = 7, BAG_FIRST = 600, BAG_LAST = 619, UPGRADE = 620, HOLES = 8, EQUIPS = 12;

// Publisher order of the 12 soul kinds (6 ids each from 320002) and their client attribute code `$`.
const KIND_ATTR = [1, 2, 4, 3, 25, 32, 31, 33, 34, 5, 7, 6];
const PCT = new Set([25, 31, 32, 33, 34]);
const BAD_LUCK = 320001; // Ách Vận: quality 1, sell only
const names = new Map(goods.filter((g) => g.kind === 48).map((g) => [g.id, g.name]));
// id → { kind, tier } ; tier 0..4 = trắng/lam/lục/tím/cam (quality 2..6), tier 5 = (Đỏ), shop only.
function info(id) {
  if (id === BAD_LUCK) return { id, attr: 0, tier: -1, quality: 1, name: names.get(id) || 'Ách Vận' };
  const n = id - 320002;
  if (!(n >= 0 && n < 72)) return null;
  const kind = Math.floor(n / 6), tier = n % 6;
  return { id, attr: KIND_ATTR[kind], tier, quality: Math.min(6, tier + 2), red: tier === 5, name: names.get(id) || `Chiến hồn #${id}` };
}
const soulId = (kind, tier) => 320002 + kind * 6 + tier;
const expNeed = (level) => rules.expBase * level * (level + 1);
function value(s) {
  const d = info(s.id);
  if (!d || !d.attr) return 0;
  return Math.round((rules.base[d.attr] || 0) * rules.tierMult[d.tier] * (1 + rules.levelStep * ((s.level || 1) - 1)));
}
const desc = (s) => { const d = info(s.id); return d?.attr ? `${d.attr},${value(s)}` : ''; };
const devourOf = (s) => { const d = info(s.id); return d?.red ? rules.redDevourExp : rules.devourExp[d?.quality || 0] || 0; };
const price = (s) => rules.sellPrice[info(s.id)?.quality || 0] || 0;
// MJ in main.js: the higher quality (then the higher or equal level) eats the other.
const stronger = (a, b) => info(a.id).quality > info(b.id).quality || (info(a.id).quality === info(b.id).quality && (a.level || 1) >= (b.level || 1));

// Holes open on a worn piece: its level band (1,20,..,120 → 1..7) plus one for a Thăng cấp. LOCAL.
function holes(it, def) {
  if (!it || !def) return 0;
  const g = def.limitGrade || 1;
  return Math.min(HOLES, 1 + Math.min(6, Math.floor(g / 20)) + ((it.ascend || 0) > 0 ? 1 : 0));
}

function state(r) {
  r.chienhon ||= {};
  const h = r.chienhon;
  if (!Array.isArray(h.board)) h.board = [];
  if (!Array.isArray(h.npcs) || h.npcs.length !== rules.npcs.length) h.npcs = rules.npcs.map((_, i) => (i === 0 ? 1 : 0));
  h.npcs[0] = 1;
  if (!h.bag || typeof h.bag !== 'object') h.bag = {};
  h.points = Math.max(0, h.points | 0);
  h.stones = Math.max(0, h.stones | 0);
  h.tid ||= 1;
  return h;
}
const worn = (r, equip) => (r.inventory?.slots || []).find((it) => it.slot === equip);

// [atk, def, crit, dodge, hp, mp, pp] — the shape gameplay.stats() sums for its systems.
function add(r) {
  const out = [0, 0, 0, 0, 0, 0, 0];
  const at = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 7: 5, 6: 6 };
  for (const it of r.inventory?.slots || []) {
    if (!(it.slot >= 1 && it.slot <= EQUIPS) || !Array.isArray(it.souls)) continue;
    for (const s of it.souls) { const d = info(s.id); if (d && at[d.attr] !== undefined) out[at[d.attr]] += value(s); }
  }
  return out;
}
// The 12 totals of `U` (chunk-IK26TID3): atk, def, hp, mp, sp, crit, dodge, 25, 32, 31, 33, 34.
const TOTAL_ORDER = [1, 2, 5, 7, 6, 3, 4, 25, 32, 31, 33, 34];
function totals(r) {
  const sum = new Map();
  let points = 0;
  for (const it of r.inventory?.slots || []) {
    if (!(it.slot >= 1 && it.slot <= EQUIPS) || !Array.isArray(it.souls)) continue;
    for (const s of it.souls) {
      const d = info(s.id); if (!d) continue;
      sum.set(d.attr, (sum.get(d.attr) || 0) + value(s));
      points += d.quality * 10 + (s.level || 1);
    }
  }
  return { stats: TOTAL_ORDER.map((a) => sum.get(a) || 0), points };
}

module.exports = function createChienHon({ send, save = () => {}, defs = new Map(), roleById = () => null,
  clients = [], wallet = () => {}, onChange = () => {}, random = Math.random }) {
  const notice = (ws, text) => send(ws, 112, (w) => w.u8(1).str(text));

  function writeSoul(w, s, bind = 0) {
    const d = info(s.id), level = s.level || 1, max = level >= rules.maxLevel ? 0 : expNeed(level);
    w.str(d.name).u8(level).u8(d.quality).i32(s.id).i32(s.cur || 0).i32(max).i32(devourOf(s))
      .u8(s.locked ? 1 : 0).u8(bind).str(desc(s));
  }
  function writeBoard(w, g) {
    const d = info(g.id);
    w.i32(g.tid).i32(g.id).i32(0).str(d.name).u8(g.level || 1).u8(d.quality).str(desc(g)).i32(price(g));
  }
  function writeBagItem(w, slot, s) { w.i32(s.id).i16(slot).i16(1).i16(0); writeSoul(w, s); }

  function bag(ws) {
    const h = state(ws.role), rows = Object.entries(h.bag).map(([k, s]) => [Number(k), s]);
    send(ws, S.Bag, (w) => { w.u16(rows.length); for (const [slot, s] of rows) writeBagItem(w, slot, s); });
  }
  function bagItem(ws, slot) {
    const s = state(ws.role).bag[slot];
    if (s) send(ws, S.BagItem, (w) => writeBagItem(w, slot, s));
    else send(ws, S.BagRemove, (w) => w.i16(slot));
  }
  function inlayInfo(ws, roleId, equip) {
    const own = roleId === -1 || roleId === ws.role.id;
    const r = own ? ws.role : roleById(roleId);
    if (!r) return;
    const it = worn(r, equip), open = holes(it, it && defs.get(it.id));
    const souls = (it?.souls || []).filter((s) => info(s.id));
    send(ws, S.InlayInfo, (w) => {
      w.u8(0).i32(own ? -1 : r.id).u8(equip).u8(open);
      if (!open) return;
      w.u8(souls.length);
      if (!souls.length) return;
      for (const s of souls) { writeSoul(w, s, 1); w.u8(s.hole); }
      const t = totals(r);
      w.i32(t.points);
      for (const v of t.stats) w.i32(v);
    });
  }
  function panel(ws) {
    const r = ws.role, h = state(r);
    send(ws, S.Panel, (w) => {
      w.i32(h.points).u8(rules.npcs.length);
      rules.npcs.forEach((n, i) => w.u8(i + 1).str(n.name).str(`${n.cost} Đồng`).u8(h.npcs[i] ? 1 : 0));
      w.u8(h.board.length);
      for (const g of h.board) writeBoard(w, g);
      w.i32(h.stones);
    });
  }
  const pointCopper = (ws) => send(ws, S.PointCopper, (w) => w.i32(state(ws.role).points).f64(ws.role.copper || 0));
  function changed(ws, { stats = false } = {}) { save(); if (stats) onChange(ws); }

  const freeBag = (h) => { for (let s = BAG_FIRST; s <= BAG_LAST; s++) if (!h.bag[s]) return s; return null; };

  function roll(weights) {
    const total = weights.reduce((a, b) => a + b, 0);
    let x = random() * total;
    for (let i = 0; i < weights.length; i++) { if ((x -= weights[i]) < 0) return i + 1; }
    return 1;
  }
  function make(h, quality) {
    const id = quality <= 1 ? BAD_LUCK : soulId(Math.floor(random() * 12), quality - 2);
    return { tid: h.tid++, id, level: 1 };
  }
  function newGem(ws, h, g) {
    send(ws, S.NewGem, (w) => {
      w.u8(rules.npcs.length);
      rules.npcs.forEach((_, i) => w.u8(i + 1).u8(h.npcs[i] ? 1 : 0));
      w.u8(0).str('');
      writeBoard(w, g);
    });
  }
  // One NPC click: pay, draw a soul, maybe meet the next NPC. Returns false when it could not run.
  function click(ws, index, quiet = false) {
    const r = ws.role, h = state(r), npc = rules.npcs[index];
    if (!npc || !h.npcs[index]) return false;
    if (h.board.length >= rules.boardMax) { if (!quiet) notice(ws, `Trong giao diện có nhiều nhất ${rules.boardMax} chiến hồn!`); return false; } // 2103
    if ((r.copper || 0) < npc.cost) { if (!quiet) notice(ws, 'Không đủ Đồng để trả chiến hồn lần này!'); return false; } // 2099
    r.copper -= npc.cost;
    h.points += rules.pointsPerClick[index] || 1;
    const g = make(h, roll(npc.weights));
    h.board.push(g);
    if (index > 0) h.npcs[index] = 0;
    if (index + 1 < rules.npcs.length && random() < npc.advance) h.npcs[index + 1] = 1;
    newGem(ws, h, g);
    return true;
  }
  function sell(ws, tid) {
    const r = ws.role, h = state(r);
    const picked = tid === -1 ? h.board.filter((g) => g.id === BAD_LUCK) : h.board.filter((g) => g.tid === tid);
    if (!picked.length) { notice(ws, tid === -1 ? 'Không có Ách Vận có thể bán!' : 'Không có chiến hồn có thể bán!'); return; } // 1159 / 2102
    const rows = picked.map((g) => ({ tid: g.tid, price: price(g) }));
    h.board = h.board.filter((g) => !picked.includes(g));
    r.copper = (r.copper || 0) + rows.reduce((a, b) => a + b.price, 0);
    send(ws, S.Sell, (w) => { w.u8(rows.length); for (const x of rows) w.i32(x.tid).i32(x.price); });
    pointCopper(ws);
  }
  function pick(ws, tid) {
    const h = state(ws.role);
    const want = tid === -1 ? h.board.filter((g) => g.id !== BAD_LUCK) : h.board.filter((g) => g.tid === tid && g.id !== BAD_LUCK);
    if (!want.length) { notice(ws, 'Không có chiến hồn có thể nhặt!'); return; } // 2100
    const moved = [];
    for (const g of want) {
      const slot = freeBag(h);
      if (slot === null) { notice(ws, 'Túi của bạn đã đầy!'); break; } // 2101
      h.bag[slot] = { id: g.id, level: g.level || 1, cur: 0 };
      moved.push(g);
    }
    if (!moved.length) return;
    h.board = h.board.filter((g) => !moved.includes(g));
    send(ws, S.Pick, (w) => { w.u8(moved.length); for (const g of moved) w.i32(g.tid); });
    bag(ws);
  }
  // `eater` takes `food`'s experience. Returns a refusal text, or null on success.
  function devour(eater, food) {
    if ((eater.level || 1) >= rules.maxLevel) return 'Chiến hồn này đã đạt cấp cao nhất, không thể thôn tính tiếp!'; // 2108
    if (food.locked) return 'Trang bị khóa không thể thôn tính'; // 1161
    eater.cur = (eater.cur || 0) + (food.cur || 0) + devourOf(food);
    while ((eater.level || 1) < rules.maxLevel && eater.cur >= expNeed(eater.level || 1)) {
      eater.cur -= expNeed(eater.level || 1); eater.level = (eater.level || 1) + 1;
    }
    if (eater.level >= rules.maxLevel) eater.cur = 0;
    return null;
  }
  function bagMove(ws, from, to) {
    const h = state(ws.role);
    const inBag = (s) => s >= BAG_FIRST && s <= UPGRADE;
    if (!inBag(from) || !inBag(to) || from === to) { if (!inBag(from)) notice(ws, 'Không thể di chuyển vật phẩm này vào túi chiến hồn!'); else if (from !== to) notice(ws, 'Xin lỗi, chỉ có thể kéo đến vị trí trống của túi chiến hồn!'); return; } // 1160 / 2175
    const a = h.bag[from], b = h.bag[to];
    if (!a) return;
    const full = (s) => (s.level || 1) >= rules.maxLevel;
    if (!b || from === UPGRADE || to === UPGRADE) {
      if ((to === UPGRADE && full(a)) || (from === UPGRADE && b && full(b))) { notice(ws, 'Chiến hồn đầy cấp không thể đặt vào cột thôn tính!'); return; } // 2113
      h.bag[to] = a; if (b) h.bag[from] = b; else delete h.bag[from];
    } else {
      const [eater, food] = stronger(a, b) ? [a, b] : [b, a];
      const err = devour(eater, food);
      if (err) { notice(ws, err); return; }
      h.bag[to] = eater; delete h.bag[from];
    }
    bagItem(ws, from); bagItem(ws, to);
    save();
  }
  function devourAll(ws) {
    const h = state(ws.role), top = h.bag[UPGRADE];
    if (!top) { notice(ws, 'Hãy đặt chiến hồn vào cột thôn tính tiến hành thôn tính!'); return; } // 2117
    if ((top.level || 1) >= rules.maxLevel) { notice(ws, 'Chiến hồn này đã đạt cấp cao nhất, không thể thôn tính tiếp!'); return; }
    const food = Object.entries(h.bag).filter(([k, s]) => Number(k) !== UPGRADE && !s.locked && stronger(top, s));
    if (!food.length) { notice(ws, 'Trong túi chiến hồn không có chiến hồn có thể thôn tính!'); return; } // 2118
    for (const [k, s] of food) {
      if ((top.level || 1) >= rules.maxLevel) break;
      if (!devour(top, s)) delete h.bag[k];
    }
    bag(ws);
    save();
  }
  function inlay(ws, equip, hole, from) {
    const r = ws.role, h = state(r), it = worn(r, equip), s = h.bag[from];
    const open = holes(it, it && defs.get(it.id));
    if (!s || !it) return send(ws, S.InlayResult, (w) => w.u8(0));
    it.souls = Array.isArray(it.souls) ? it.souls : [];
    if (hole === 255) {
      hole = 0;
      for (let i = 1; i <= open; i++) if (!it.souls.some((x) => x.hole === i)) { hole = i; break; }
      if (!hole) { notice(ws, 'Rất tiếc, trang bị hiện tại không có ô trống có thể khảm nạm!'); return send(ws, S.InlayResult, (w) => w.u8(0)); } // 2170
    }
    if (!(hole >= 1 && hole <= open)) { notice(ws, 'Vị trí khảm chưa mở, hãy tăng cấp trang bị!'); return send(ws, S.InlayResult, (w) => w.u8(0)); } // 2116
    const there = it.souls.find((x) => x.hole === hole);
    const attr = info(s.id)?.attr;
    if (it.souls.some((x) => x !== there && info(x.id)?.attr === attr)) { notice(ws, 'Chiến hồn có thuộc tính giống nhau không thể khảm trên cùng một trang bị!'); return send(ws, S.InlayResult, (w) => w.u8(0)); } // 2114
    if (there) {
      // The client confirms B4 (stronger eats weaker) before sending; the survivor stays in the hole.
      const [eater, food] = stronger(there, s) ? [there, s] : [s, there];
      const err = devour(eater, food);
      if (err) { notice(ws, err); return send(ws, S.InlayResult, (w) => w.u8(0)); }
      it.souls = it.souls.filter((x) => x !== there);
      it.souls.push({ id: eater.id, level: eater.level, cur: eater.cur || 0, hole });
    } else it.souls.push({ id: s.id, level: s.level || 1, cur: s.cur || 0, hole });
    delete h.bag[from];
    bagItem(ws, from);
    changed(ws, { stats: true });
    send(ws, S.InlayResult, (w) => w.u8(1));
  }
  function inlayMove(ws, equip, from, to) {
    const it = worn(ws.role, equip), open = holes(it, it && defs.get(it.id));
    const s = it?.souls?.find((x) => x.hole === from);
    if (!s) return send(ws, S.MoveResult, (w) => w.u8(0));
    if (!(to >= 1 && to <= open)) { notice(ws, 'Vị trí khảm chưa mở, hãy tăng cấp trang bị!'); return send(ws, S.MoveResult, (w) => w.u8(0)); }
    if (it.souls.some((x) => x.hole === to)) { notice(ws, 'Hai chiến hồn đã khảm không thể thôn tính lẫn nhau!'); return send(ws, S.MoveResult, (w) => w.u8(0)); } // 2115
    s.hole = to;
    changed(ws);
    send(ws, S.MoveResult, (w) => w.u8(1));
  }
  function inlayRemove(ws, equip, hole, to) {
    const h = state(ws.role), it = worn(ws.role, equip);
    const s = it?.souls?.find((x) => x.hole === hole);
    if (!s) return send(ws, S.RemoveResult, (w) => w.u8(0));
    if (to === -1) to = freeBag(h);
    if (to === null || !(to >= BAG_FIRST && to <= BAG_LAST) || h.bag[to]) {
      notice(ws, to === null ? 'Túi của bạn đã đầy!' : 'Xin lỗi, chỉ có thể kéo đến vị trí trống của túi chiến hồn!');
      return send(ws, S.RemoveResult, (w) => w.u8(0));
    }
    it.souls = it.souls.filter((x) => x !== s);
    if (!it.souls.length) delete it.souls;
    h.bag[to] = { id: s.id, level: s.level || 1, cur: s.cur || 0 };
    bagItem(ws, to);
    changed(ws, { stats: true });
    send(ws, S.RemoveResult, (w) => w.u8(1));
  }
  function shopList(ws, type, page) {
    const h = state(ws.role);
    let rows, pages = 1;
    if (type === 0) {
      const counts = new Map();
      for (const s of Object.values(h.bag)) {
        const d = info(s.id);
        if (d && d.quality === 6 && !d.red && !s.locked) counts.set(s.id, (counts.get(s.id) || 0) + 1);
      }
      const all = [...counts].map(([id, count]) => ({ id, count }));
      pages = Math.max(1, Math.ceil(all.length / rules.shopPageSize));
      page = Math.min(Math.max(1, page || 1), pages);
      rows = all.slice((page - 1) * rules.shopPageSize, page * rules.shopPageSize).map((x) => ({ ...x, price: rules.stoneForOrange }));
    } else {
      page = 1;
      rows = Array.from({ length: 12 }, (_, k) => ({ id: soulId(k, 5), count: 1, price: rules.redPrice }));
    }
    send(ws, S.ShopList, (w) => {
      w.i32(type).i32(pages).i32(page).i32(rows.length);
      for (const x of rows) { const d = info(x.id); w.i32(x.id).str(d.name).i32(1).i32(x.count).u8(d.quality).str(desc({ id: x.id, level: 1 })).i32(x.price); }
      w.i32(h.stones);
    });
  }
  function toStone(ws, id, count) {
    const h = state(ws.role), d = info(id);
    const own = Object.entries(h.bag).filter(([, s]) => s.id === id && !s.locked).sort((a, b) => (a[1].level || 1) - (b[1].level || 1));
    if (!d || d.quality !== 6 || d.red || count < 1 || own.length < count) return send(ws, S.GemToStone, (w) => w.u8(0));
    for (const [k] of own.slice(0, count)) delete h.bag[k];
    h.stones += count * rules.stoneForOrange;
    bag(ws); save();
    send(ws, S.GemToStone, (w) => w.u8(1));
  }
  function toGem(ws, id) {
    const h = state(ws.role), d = info(id);
    if (!d?.red) return send(ws, S.StoneToGem, (w) => w.u8(0));
    if (h.stones < rules.redPrice) { notice(ws, 'Chiến Hồn thạch không đủ, không thể đổi !'); return send(ws, S.StoneToGem, (w) => w.u8(0)); } // 3388
    const slot = freeBag(h);
    if (slot === null) { notice(ws, 'Túi của bạn đã đầy!'); return send(ws, S.StoneToGem, (w) => w.u8(0)); }
    h.stones -= rules.redPrice;
    h.bag[slot] = { id, level: 1, cur: 0 };
    bagItem(ws, slot); save();
    send(ws, S.StoneToGem, (w) => w.u8(1));
  }

  function handle(ws, id, b) {
    if (id === 261 && b.length === 5 && b[2] === BAG_TYPE) { bagMove(ws, b.readInt16BE(0), b.readInt16BE(3)); return true; }
    if (id < 2790 || id > 2820 || !Object.values(C).includes(id)) return false;
    const r = ws.role;
    if (!r) return true;
    if (id === C.ShopList) { if (b.length !== 4 && b.length !== 8) throw Error('chienhon shop length'); }
    else if (SIZES[id] !== undefined && b.length !== SIZES[id]) throw Error('chienhon length');
    const h = state(r);
    switch (id) {
      case C.PanelOpen: panel(ws); break;
      case C.Click: {
        const index = b[0] - 1;
        if (b[1]) notice(ws, 'Mượn Lực chưa có đạo cụ trên server này; lần này trừ Đồng như thường.');
        if (click(ws, index)) { pointCopper(ws); changed(ws, { stats: true }); }
        break;
      }
      case C.Auto: {
        if (b[0]) { notice(ws, 'Khi [Mượn Lực], không hỗ trợ dùng [Chiến hồn hết]!'); break; } // 2171
        let n = 0;
        for (;;) {
          const index = h.npcs.reduce((best, on, i) => (on ? i : best), 0);
          if (!click(ws, index, n > 0)) break;
          n++;
          // VIP auto sells white-and-below as it goes (tooltip of 一键战魂).
          const cheap = h.board.filter((g) => info(g.id).quality <= 2);
          if (cheap.length) for (const g of cheap) sell(ws, g.tid);
        }
        if (n) { pointCopper(ws); changed(ws, { stats: true }); }
        break;
      }
      case C.Pick: pick(ws, b.readInt32BE(0)); save(); break;
      case C.Sell: sell(ws, b.readInt32BE(0)); changed(ws, { stats: true }); break;
      case C.ChieuHon: {
        const cost = rules.chieuHon.tpoint;
        r.wallet ||= { gold: 0, locked: 0 };
        if (h.board.length >= rules.boardMax) { notice(ws, `Trong giao diện có nhiều nhất ${rules.boardMax} chiến hồn!`); break; }
        if ((r.wallet.gold || 0) < cost) { notice(ws, 'Vàng không đủ, không thể thu thập Chiến Hồn .'); break; } // 3387
        r.wallet.gold -= cost;
        const g = make(h, random() < rules.chieuHon.orangeChance ? 6 : 5);
        h.board.push(g);
        newGem(ws, h, g);
        wallet(ws);
        if (info(g.id).quality === 6) {
          const text = `[${r.name}] rút được chiến hồn cực phẩm [${info(g.id).name}]`; // 2107
          for (const peer of clients) if (peer.role) send(peer, 112, (w) => w.u8(0).str(text));
        }
        save();
        break;
      }
      case C.OrangeCard: notice(ws, 'Bạn chưa có Thẻ Chiến Hồn Cam.'); break;
      case C.ExchangePoint: {
        const n = Math.floor(h.points / rules.pointsPerStone);
        if (!n) { notice(ws, `Cần ít nhất ${rules.pointsPerStone} tích điểm để đổi 1 Chiến Hồn Thạch.`); break; }
        h.points -= n * rules.pointsPerStone; h.stones += n;
        notice(ws, `Đổi được ${n} Chiến Hồn Thạch.`);
        panel(ws); save();
        break;
      }
      case C.ShopList: shopList(ws, b.readInt32BE(0), b.length === 8 ? b.readInt32BE(4) : 1); break;
      case C.GemToStone: toStone(ws, b.readInt32BE(0), b.readInt32BE(4)); break;
      case C.StoneToGem: toGem(ws, b.readInt32BE(0)); break;
      case C.DevourAll: devourAll(ws); break;
      case C.Lock: {
        const s = h.bag[b.readInt16BE(0)];
        if (s) { s.locked = b[2] === 1; bagItem(ws, b.readInt16BE(0)); save(); }
        break;
      }
      case C.InlayOpen: {
        const roleId = b.readInt32BE(0), equip = b[4];
        if (!(equip >= 1 && equip <= EQUIPS)) break;
        if (roleId === -1) bag(ws);
        inlayInfo(ws, roleId, equip);
        break;
      }
      case C.Inlay: inlay(ws, b[0], b[1], b.readInt16BE(2)); break;
      case C.InlayMove: inlayMove(ws, b[0], b[1], b[2]); break;
      case C.InlayRemove: inlayRemove(ws, b[0], b[1], b.readInt16BE(2)); break;
    }
    return true;
  }

  // GM: put a soul straight into the soul bag. Returns the slot, or null when the bag is full.
  function grant(r, id, level = 1) {
    if (!info(id)) return null;
    const h = state(r), slot = freeBag(h);
    if (slot === null) return null;
    h.bag[slot] = { id, level: Math.max(1, Math.min(rules.maxLevel, level | 0)), cur: 0 };
    return slot;
  }

  return { handle, add, grant, bag, panel };
};
module.exports.packets = { S, C, sizes: SIZES };
module.exports.info = info;
module.exports.add = add;
module.exports.holes = holes;
module.exports.soulIds = () => [BAD_LUCK, ...Array.from({ length: 72 }, (_, n) => 320002 + n)];
