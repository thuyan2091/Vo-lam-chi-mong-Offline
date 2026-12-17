'use strict';
// Gift packs ("Túi ...", "Lễ-Túi ...", "Bộ ...", "Hộp ...", "Rương ...") and EXP boxes opened from the bag.
//
// The client sends every non-equipment double-click as C260 Use (chunk-LTSCT4IL.js activate()/use()),
// and no captured table lists what a pack contains. The only source is the item's own description
// from the original catalog, e.g. "Mở ra sẽ nhận được [Bùa Bế Quan]*5" or
// "A. Long Thú Cân*128(khóa)\nB. Hộp Kinh Nghiệm Loại 5*8(khóa)". So the contents are read from that
// text and resolved to catalog items by exact name. LOCAL rules (no original behaviour captured):
//   - an item is a pack only when its text resolves to at least one other catalog item with a count;
//     a pack whose text names no countable item ("Túi Quà Cấp 5", "Rương Tứ Linh") stays unopened;
//   - "ngẫu nhiên"/"có cơ hội" packs grant one listed entry at random (a "3-5 [X]" range is rolled);
//   - "chọn ... 1 trong" packs have no picker in this client build, so they grant the first option;
//   - the bound "(khóa)" marker is ignored: local inventory records carry no bind flag;
//   - "N Tpoint" credits wallet.gold, "N vàng khóa" credits wallet.locked.
// EXP boxes (drugType 12) add drugValue experience per box; their limitGrade is the level gate.

const norm = s => String(s || '').normalize('NFC').toLowerCase().replace(/[“”"']/g, '').replace(/\s+/g, ' ').trim();
const LOCK = /\s*[([]\s*kh[oó]a\s*[)\]]\s*/giu;
const KINDS = new Set([11, 15, 22, 24]);

function plain(desc) {
  return String(desc || '').normalize('NFC')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\\n/g, '\n');
}

function createIndex(defs) {
  const byName = new Map();
  for (const d of defs) {
    if (!d?.name || !Number.isSafeInteger(d.id) || d.id <= 0) continue;
    const k = norm(d.name);
    if (!byName.has(k)) byName.set(k, d);
  }
  const names = [...byName.keys()].filter(k => k.length >= 4).sort((a, b) => b.length - a.length);
  function resolve(raw, loose = true) {
    let s = norm(String(raw).replace(LOCK, ' '));
    s = s.replace(/^[a-h]\s*[.)]\s*/, '').replace(/[:：]$/, '').trim();
    if (!s) return null;
    const tries = [s, s.replace(/\s*\([^)]*\)\s*$/, ''), s.replace(/\s+loại\s+(\d+)$/, ' (loại $1)'),
      s.replace(/\s+lv\s*(\d+)$/, ' (loại $1)')];
    for (const t of tries) if (byName.has(t)) return byName.get(t);
    // "Sau khi mở nhận được Thông Tím" → the longest catalog name (two words or more) the phrase ends with.
    if (loose) for (const n of names) if (n.includes(' ') && s.endsWith(' ' + n)) return byName.get(n);
    return null;
  }
  return { resolve };
}

function parse(def, index) {
  const text = plain(def?.desc);
  if (!text) return null;
  const lower = norm(text);
  const mode = /chọn[^.]*1 trong|1 trong các/.test(lower) ? 'pick'
    : /ngẫu nhiên|có cơ hội/.test(lower) ? 'random' : 'all';
  const items = [];
  const push = (d, min, max = min) => {
    if (!d || d.id === def.id || !(min > 0)) return;
    const old = items.find(it => it.id === d.id && it.min === min && it.max === max);
    if (!old) items.push({ id: d.id, name: d.name, min, max });
  };
  // One entry per line / comma / "+" / "A." label ("…gồm:A. Hồng Đỏ (Khóa) x2B. Mảnh …" has no newlines).
  const chunks = text.replace(/(^|[^A-Za-zÀ-ỹ])([A-H])\.\s*/gu, '$1\n').split(/\n|,|;|，|\+/);
  for (const raw of chunks) {
    const c = raw.split(/\s+-\s+/)[0].trim();
    if (!c) continue;
    let hit = false;
    // "[Name]*N" / "[Name] xN"
    for (const m of c.matchAll(/\[([^\]]+)\]\s*(?:\(\s*kh[oó]a\s*\)\s*)?[*x×]\s*(\d+)/giu)) {
      const d = index.resolve(m[1]); if (d) { push(d, +m[2]); hit = true; }
    }
    // "N [Name]" / "3-5 [Name]" / "1 đến 3 [Name]"
    if (!hit) for (const m of c.matchAll(/(\d+)\s*(?:(?:-|đến)\s*(\d+)\s*)?\[([^\]]+)\]/gu)) {
      const d = index.resolve(m[3]); if (d) { push(d, +m[1], m[2] ? +m[2] : +m[1]); hit = true; }
    }
    if (hit) continue;
    // Plain "Name (Khóa) x20" / "Name*N(khóa)" / "Túi Bí Kíp (Hiếm)*3".
    const p = c.replace(LOCK, ' ').trim();
    const m = p.match(/^(.*?)\s*[*×]\s*(\d+)\b/u) || p.match(/^(.*\S)\s+x\s*(\d+)\s*$/iu);
    if (m) push(index.resolve(m[1].split(/:\s*/).pop()), +m[2]);
  }
  // "chọn để nhận 1 trong các vật phẩm sau:<br>A<br>B" — one option per line, count 1.
  if (!items.length && mode === 'pick') {
    const lines = text.split('\n'), from = lines.findIndex(l => /1 trong/i.test(l));
    for (const line of lines.slice(from + 1)) push(index.resolve(line, false), 1);
  }
  let gold = 0, locked = 0, m;
  if ((m = lower.match(/(\d[\d.]*)\s*tpoint/))) gold = +m[1].replace(/\./g, '');
  if ((m = lower.match(/(\d[\d.]*)\s*vàng khóa/))) locked = +m[1].replace(/\./g, '');
  if (!items.length && !gold && !locked) return null;
  return { mode, items, gold, locked };
}

function create({ defs, rng = Math.random }) {
  const index = createIndex(defs);
  const cache = new Map();
  function contents(def) {
    if (!def || !KINDS.has(def.kind)) return null;
    if (!cache.has(def.id)) cache.set(def.id, parse(def, index));
    return cache.get(def.id);
  }
  // One roll of a pack: the concrete grants (id, count) plus currency.
  function roll(pack) {
    const one = it => ({ id: it.id, name: it.name, count: it.min + Math.floor(rng() * (it.max - it.min + 1)) });
    let list = pack.items;
    if (pack.mode === 'pick') list = list.slice(0, 1);
    else if (pack.mode === 'random' && list.length > 1) list = [list[Math.floor(rng() * list.length)]];
    return { grants: list.map(one), gold: pack.gold, locked: pack.locked };
  }
  return { contents, roll };
}

module.exports = { create, parse, createIndex, plain, KINDS };
