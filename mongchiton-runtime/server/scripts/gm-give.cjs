// GM tool, offline: send items / chiến hồn / money to characters while the server is STOPPED.
// Items and money arrive as system mail (Phi Cáp Truyền Thư) to claim in game; souls go straight
// into the soul bag. Same rules as the admin page's "GM: gửi quà" (server/src/admin/gm.cjs).
// Usage:
//   node server/scripts/gm-give.cjs <account|character-name|--all> [item:<id>x<count>]... \
//        [soul:<id>@<level>]... [copper:<n>] [gold:<n>] [locked:<n>] [title:"..."]
//   node server/scripts/gm-give.cjs --find <tên vật phẩm>
// Example: node server/scripts/gm-give.cjs an123 item:1201x10 soul:320007@5 copper:1000000
// The live server rewrites every character on each checkpoint, so stop it first; with the server
// running, use /admin/ → "Công cụ GM" or the in-game "/gm" chat commands instead.
const fs = require('node:fs');
const path = require('node:path');
const gm = require('../src/admin/gm.cjs');
const { itemDefinitions } = require('../src/gameplay/inventory.cjs');

function parse(args) {
  const b = { items: [], souls: [], mode: 'mail' };
  for (const a of args) {
    let m;
    if ((m = /^item:(\d+)(?:x(\d+))?$/i.exec(a))) b.items.push({ id: Number(m[1]), count: Number(m[2] || 1) });
    else if ((m = /^soul:(\d+)(?:@(\d+))?$/i.exec(a))) b.souls.push({ id: Number(m[1]), level: Number(m[2] || 1) });
    else if ((m = /^(copper|gold|locked):(\d+)$/i.exec(a))) b[m[1].toLowerCase()] = Number(m[2]);
    else if ((m = /^title:(.+)$/i.exec(a))) b.title = m[1];
    else throw Error(`không hiểu tham số "${a}"`);
  }
  return gm.spec(b);
}

function giveAll(roles, who, spec) {
  const mail = require('../src/gameplay/mail.cjs')({ send: () => {}, clients: [], roles: () => roles, save: () => {} });
  const souls = require('../src/gameplay/chien-hon.cjs')({ send: () => {} });
  const list = who === '--all' ? roles : roles.filter((r) => r.account === who || r.name === who);
  if (!list.length) throw Error(`không có nhân vật nào cho "${who}"`);
  const ctx = { grant: () => false, mail: (r, o) => mail.deliver(r, o), soul: (r, id, lv) => souls.grant(r, id, lv) };
  return list.map((r) => gm.give(r, spec, ctx));
}

async function main() {
  const [who, ...rest] = process.argv.slice(2);
  if (who === '--find') {
    const q = rest.join(' ').normalize('NFC').toLowerCase();
    for (const d of itemDefinitions.filter((d) => d.name.toLowerCase().includes(q)).slice(0, 30)) console.log(d.id, d.name);
    return;
  }
  if (!who || !rest.length) throw Error('usage: gm-give.cjs <account|name|--all> item:<id>x<n> soul:<id>@<lv> copper:<n> gold:<n>');
  const spec = parse(rest);
  if (process.env.MYSQL_URL) {
    const mysql = require('mysql2/promise');
    const pool = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 1 });
    try {
      const [rows] = who === '--all'
        ? await pool.execute('SELECT id, state_json FROM characters')
        : await pool.execute('SELECT id, state_json FROM characters WHERE account = ? OR name = ?', [who, who]);
      const roles = rows.map((row) => (typeof row.state_json === 'string' ? JSON.parse(row.state_json) : row.state_json));
      for (const line of giveAll(roles, who === '--all' ? '--all' : who, spec)) console.log(line);
      for (let i = 0; i < rows.length; i++) await pool.execute('UPDATE characters SET state_json = ? WHERE id = ?', [JSON.stringify(roles[i]), rows[i].id]);
    } finally { await pool.end(); }
  } else {
    const file = process.env.STATE_FILE || path.join(__dirname, '../storage/state.json');
    const db = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const line of giveAll(db.roles, who, spec)) console.log(line);
    fs.writeFileSync(file + '.tmp', JSON.stringify(db), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { parse, giveAll };
