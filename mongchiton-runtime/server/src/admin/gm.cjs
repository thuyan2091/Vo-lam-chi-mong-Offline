// GM tool: hand items, chiến hồn and money to one character, a whole account, everyone online or
// every character. Shared by the admin page (POST /admin-api/gm-give), the in-game chat commands
// of GM-flagged characters ("/gm ...") and the offline script server/scripts/gm-give.cjs.
// Items go into the bag; whatever does not fit is sent as system mail (Phi Cáp Truyền Thư), which
// also reaches characters that are offline. Mode "mail" sends everything by mail.
const { itemDefinitions } = require('../gameplay/inventory.cjs');
const chienHon = require('../gameplay/chien-hon.cjs');

const MAX_LINES = 50, MAX_COUNT = 9999, MONEY_MAX = 1e12, MAIL_LINES = 16;
const itemById = new Map(itemDefinitions.map((d) => [d.id, d]));

class GmError extends Error {}
function int(v, min, max, label) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new GmError(`${label}: cần số nguyên từ ${min.toLocaleString('vi-VN')} đến ${max.toLocaleString('vi-VN')}.`);
  return n;
}

// Validates a request body into a spec. Throws GmError with a Vietnamese message.
function spec(b = {}) {
  const items = (Array.isArray(b.items) ? b.items : []).map((x, i) => {
    const id = int(x?.id, 1, 2 ** 31 - 1, `Dòng ${i + 1}: mã vật phẩm`);
    if (!itemById.has(id)) throw new GmError(`Không có vật phẩm #${id} trong danh mục.`);
    return { id, count: int(x?.count ?? 1, 1, MAX_COUNT, `Dòng ${i + 1}: số lượng`) };
  });
  const souls = (Array.isArray(b.souls) ? b.souls : []).map((x, i) => {
    const id = int(x?.id, 1, 2 ** 31 - 1, `Chiến hồn ${i + 1}: mã`);
    if (!chienHon.info(id) || id === 320001) throw new GmError(`#${id} không phải chiến hồn có thể khảm.`);
    return { id, level: int(x?.level ?? 1, 1, 10, `Chiến hồn ${i + 1}: cấp`), count: int(x?.count ?? 1, 1, 20, `Chiến hồn ${i + 1}: số lượng`) };
  });
  if (items.length + souls.length > MAX_LINES) throw new GmError(`Tối đa ${MAX_LINES} dòng mỗi lần.`);
  const money = (k, label) => (b[k] === undefined || b[k] === '' ? 0 : int(b[k], 0, MONEY_MAX, label));
  const out = {
    items, souls,
    copper: money('copper', 'Đồng'), gold: money('gold', 'TPoint'), locked: money('locked', 'TPoint khóa'),
    mode: b.mode === 'mail' ? 'mail' : 'bag',
    title: String(b.title ?? '').normalize('NFC').trim().slice(0, 64) || 'Quà từ GM',
    message: String(b.message ?? '').normalize('NFC').trim().slice(0, 500) || 'Quản trị viên gửi tặng bạn phần quà này.',
  };
  if (!items.length && !souls.length && !out.copper && !out.gold && !out.locked) throw new GmError('Chưa chọn vật phẩm, chiến hồn hay tiền nào để gửi.');
  return out;
}

// Gives `s` to one role. ctx: { grant(r,id,count) → bool, soul(r,id,level) → slot|null, mail(r,opts) }.
function give(r, s, ctx) {
  r.wallet ||= { gold: 0, locked: 0 };
  const name = (id) => itemById.get(id)?.name || `#${id}`;
  const done = [], mailed = [];
  let lost = 0;
  if (s.mode === 'bag') {
    for (const x of s.items) (ctx.grant(r, x.id, x.count) ? done : mailed).push(x);
    if (s.copper) r.copper = Math.min(MONEY_MAX, (r.copper || 0) + s.copper);
    if (s.gold) r.wallet.gold = Math.min(MONEY_MAX, (r.wallet.gold || 0) + s.gold);
    if (s.locked) r.wallet.locked = Math.min(MONEY_MAX, (r.wallet.locked || 0) + s.locked);
  } else mailed.push(...s.items);
  const money = s.mode === 'mail' ? { copper: s.copper, gold: s.gold, locked: s.locked } : { copper: 0, gold: 0, locked: 0 };
  if (mailed.length || money.copper || money.gold || money.locked) {
    if (typeof ctx.mail !== 'function') { lost = mailed.length; mailed.length = 0; }
    else {
      const chunks = [];
      for (let i = 0; i < mailed.length; i += MAIL_LINES) chunks.push(mailed.slice(i, i + MAIL_LINES));
      if (!chunks.length) chunks.push([]);
      chunks.forEach((lines, i) => ctx.mail(r, {
        from: 'GM', title: s.title + (chunks.length > 1 ? ` (${i + 1}/${chunks.length})` : ''), body: s.message,
        items: lines.map((x) => ({ id: x.id, count: x.count, bind: false })), ...(i === 0 ? money : {}),
      }));
    }
  }
  let souls = 0, soulsFull = 0;
  for (const x of s.souls) for (let n = 0; n < x.count; n++) (ctx.soul?.(r, x.id, x.level) != null ? souls++ : soulsFull++);
  const parts = [];
  if (done.length) parts.push(`${done.length} loại vào túi (${done.slice(0, 3).map((x) => `${x.count} × ${name(x.id)}`).join(', ')}${done.length > 3 ? '…' : ''})`);
  if (mailed.length) parts.push(`${mailed.length} loại qua thư`);
  if (lost) parts.push(`${lost} loại không gửi được vì túi đầy`);
  const cash = [s.copper && `${s.copper.toLocaleString('vi-VN')} Đồng`, s.gold && `${s.gold.toLocaleString('vi-VN')} TPoint`, s.locked && `${s.locked.toLocaleString('vi-VN')} TPoint khóa`].filter(Boolean);
  if (cash.length) parts.push(cash.join(', ') + (s.mode === 'mail' ? ' qua thư' : ''));
  if (souls) parts.push(`${souls} chiến hồn vào túi chiến hồn`);
  if (soulsFull) parts.push(`${soulsFull} chiến hồn không vào được vì túi chiến hồn đầy (20 ô)`);
  return `${r.name}: ${parts.join('; ') || 'không có gì thay đổi'}.`;
}

// Who gets it. target: role | account | online | all.
function targets(all, online, b = {}) {
  const t = b.target || 'role';
  if (t === 'role') {
    const id = int(b.roleId, 1, 2 ** 31 - 1, 'ID nhân vật');
    const r = all.find((v) => v.id === id);
    if (!r) throw new GmError('Không tìm thấy nhân vật.');
    return [r];
  }
  if (t === 'account') {
    const acc = String(b.account ?? '').trim().toLowerCase();
    const list = all.filter((v) => String(v.account).toLowerCase() === acc);
    if (!acc || !list.length) throw new GmError(`Tài khoản "${acc}" không có nhân vật nào.`);
    return list;
  }
  if (t === 'online') { const list = all.filter((v) => online(v)); if (!list.length) throw new GmError('Không có ai đang online.'); return list; }
  if (t === 'all') { if (!all.length) throw new GmError('Server chưa có nhân vật nào.'); return all; }
  throw new GmError('Đối tượng nhận không hợp lệ.');
}

// In-game chat: "/gm item <id> [số]", "/gm hon <id> [cấp]", "/gm dong <số>", "/gm tpoint <số>",
// "/gm tim <tên>", "/gm help". Returns null when the text is not a GM command.
const HELP = 'Lệnh GM: /gm item <mã> [số lượng] · /gm hon <mã 320002-320073> [cấp] · /gm dong <số> · /gm tpoint <số> · /gm tim <tên vật phẩm>';
function command(text) {
  const m = /^\s*[/!]gm(?:\s+(.*))?$/i.exec(String(text || ''));
  if (!m) return null;
  const [op = 'help', ...args] = (m[1] || '').trim().split(/\s+/).filter(Boolean);
  const k = op.toLowerCase();
  try {
    if (k === 'item' || k === 'vp') return { spec: spec({ items: [{ id: args[0], count: args[1] ?? 1 }] }) };
    if (k === 'hon' || k === 'soul') return { spec: spec({ souls: [{ id: args[0], level: args[1] ?? 1 }] }) };
    if (k === 'dong' || k === 'copper') return { spec: spec({ copper: args[0] }) };
    if (k === 'tpoint' || k === 'gold') return { spec: spec({ gold: args[0] }) };
    if (k === 'tim' || k === 'find') {
      const q = args.join(' ').normalize('NFC').toLowerCase();
      if (!q) return { reply: 'Cần nhập tên vật phẩm để tìm.' };
      const hits = itemDefinitions.filter((d) => d.name.toLowerCase().includes(q)).slice(0, 8);
      return { reply: hits.length ? hits.map((d) => `${d.id} ${d.name}`).join(' · ') : 'Không tìm thấy vật phẩm nào.' };
    }
    return { reply: HELP };
  } catch (e) {
    if (e instanceof GmError) return { reply: e.message };
    throw e;
  }
}

module.exports = { spec, give, targets, command, GmError, HELP, MAX_LINES };
