/**
 * Laporan Penghasilan — server (Google Apps Script)
 * Database: tab-tab DB_* di spreadsheet ini.
 *
 * Pemasangan singkat (lengkapnya di README.md):
 * 1. Buka spreadsheet → Extensions → Apps Script, tempel seluruh file ini.
 * 2. Jalankan fungsi `setup` sekali (izinkan akses).
 * 3. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 * 4. Salin URL /exec ke index.html (API_URL).
 * Login pertama: username `admin`, password `admin123` — segera ganti.
 */

const SH = { LAP: 'DB_LAPORAN', ADM: 'DB_ADMIN', DIV: 'DB_DIVISI', USR: 'DB_PENGGUNA', CFG: 'DB_PENGATURAN' };
const COLS = {
  LAP: ['id', 'tgl', 'admin', 'divisi', 'omset', 'hpp', 'iklan', 'bonus', 'chat', 'closing', 'ket', 'oleh', 'diubah',
        'pembeli', 'hp', 'platform', 'kirim', 'resi', 'harga', 'diskon', 'ongkir', 'cbongkir', 'cod', 'retur'],
  ADM: ['id', 'nama', 'divisi', 'aktif', 'username'],
  DIV: ['nama'],
  USR: ['username', 'nama', 'role', 'salt', 'hash', 'aktif'],
  CFG: ['key', 'value']
};
const LEVEL = { pembaca: 0, kontributor: 1, editor: 2, pemilik: 3 };
const NUMS = ['omset', 'hpp', 'iklan', 'bonus', 'chat', 'closing', 'harga', 'diskon', 'ongkir', 'cbongkir', 'cod', 'retur'];
const TEXTS = { ket: 200, pembeli: 80, hp: 30, platform: 40, kirim: 40, resi: 60 };
const DEFAULT_DIVISI = ['RUMAH', 'PLAT', 'ABAYA', 'SHOPEE', 'LABEL', 'AI', 'LAINNYA'];
const SESSION_SECONDS = 21600; // 6 jam, diperpanjang tiap ada aktivitas

/* ================= helper sheet ================= */
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function sheet_(k) {
  let s = ss_().getSheetByName(SH[k]);
  if (!s) {
    s = ss_().insertSheet(SH[k]);
    s.getRange(1, 1, 1, COLS[k].length).setValues([COLS[k]]).setFontWeight('bold');
    s.setFrozenRows(1);
    if (k === 'LAP') s.getRange('A:B').setNumberFormat('@');
    if (k === 'ADM' || k === 'USR') s.getRange('A:A').setNumberFormat('@');
  }
  return s;
}
function ensureHeader_(k) {
  const s = sheet_(k), w = COLS[k].length;
  const cur = s.getRange(1, 1, 1, Math.max(w, s.getLastColumn() || 1)).getValues()[0];
  if (COLS[k].some((c, i) => cur[i] !== c)) {
    s.getRange(1, 1, 1, w).setValues([COLS[k]]).setFontWeight('bold');
    if (k === 'LAP') ['hp', 'resi'].forEach(c => { const i = COLS.LAP.indexOf(c) + 1; s.getRange(1, i, s.getMaxRows(), 1).setNumberFormat('@'); });
  }
}
function read_(k) {
  const s = sheet_(k), v = s.getDataRange().getValues(), h = COLS[k], out = [];
  for (let r = 1; r < v.length; r++) {
    if (v[r].every(c => c === '' || c === null)) continue;
    const o = { _r: r + 1 };
    h.forEach((c, i) => o[c] = v[r][i]);
    out.push(o);
  }
  return out;
}
function rowOf_(k, o) { return COLS[k].map(c => safe_(o[c])); }
function safe_(v) {
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v; // cegah formula injection
  return v === undefined || v === null ? '' : v;
}
function append_(k, objs) {
  if (!objs.length) return;
  const s = sheet_(k);
  s.getRange(s.getLastRow() + 1, 1, objs.length, COLS[k].length).setValues(objs.map(o => rowOf_(k, o)));
}
function update_(k, r, o) { sheet_(k).getRange(r, 1, 1, COLS[k].length).setValues([rowOf_(k, o)]); }
function delete_(k, r) { sheet_(k).deleteRow(r); }
function bool_(v) { return v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1'; }
function str_(v, max) { return String(v === undefined || v === null ? '' : v).trim().slice(0, max || 200); }
function id_(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function now_() { return new Date().toISOString(); }
function tz_() { return ss_().getSpreadsheetTimeZone(); }
function fmtTgl_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return s;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}
function guessDiv_(nama) {
  const m = String(nama).match(/\(([^)]+)\)\s*$/);
  if (m) return m[1].trim().toUpperCase();
  if (/\bAI$/i.test(nama)) return 'AI';
  return 'LAINNYA';
}

/* ================= setup ================= */
function setup() {
  Object.keys(SH).forEach(sheet_);
  Object.keys(SH).forEach(ensureHeader_);
  if (!read_('USR').length) {
    const salt = Utilities.getUuid();
    append_('USR', [{ username: 'admin', nama: 'Pemilik', role: 'pemilik', salt: salt, hash: hash_('admin123', salt), aktif: true }]);
  }
  if (!read_('DIV').length) append_('DIV', DEFAULT_DIVISI.map(n => ({ nama: n })));
  if (!read_('CFG').length) append_('CFG', [{ key: 'title', value: 'Laporan Penghasilan' }, { key: 'subtitle', value: '' }]);
  Logger.log('Siap. Login pertama: admin / admin123 (segera ganti password).');
}

/** Impor tab bulanan bergaya "PERKIRAAN PROFIT HARIAN". Ganti nama tab sesuai kebutuhan lalu jalankan. */
function imporDesember2026() { Logger.log(imporTab_('DESEMBER 2026')); }

function imporTab_(name) {
  setup();
  const s = ss_().getSheetByName(name);
  if (!s) throw new Error('Tab "' + name + '" tidak ditemukan');
  const v = s.getDataRange().getValues();
  let hr = v.findIndex(r => r.some(c => String(c).trim().toUpperCase() === 'ADMIN') && r.some(c => String(c).trim().toUpperCase() === 'OMSET'));
  if (hr < 0) throw new Error('Baris judul (ADMIN, OMSET, ...) tidak ditemukan');
  const H = v[hr].map(c => String(c).trim().toUpperCase()), col = n => H.indexOf(n);
  const c = { tgl: col('TANGGAL'), admin: col('ADMIN'), omset: col('OMSET'), hpp: col('HPP'), iklan: col('BIAYA IKLAN'), bonus: col('BONUS CLOSING'), chat: col('JML CHAT'), closing: col('JML CLOSING'), ket: col('KETERANGAN') };
  const existing = new Set(read_('LAP').map(e => fmtTgl_(e.tgl) + '|' + e.admin));
  const admins = read_('ADM'), adminNames = new Set(admins.map(a => a.nama));
  const divs = new Set(read_('DIV').map(d => d.nama));
  const num = x => Math.max(0, Math.round(Number(String(x).replace(/[^\d.-]/g, '')) || 0));
  let tgl = '', rows = [], newAdm = [], newDiv = [], skip = 0;
  for (let r = hr + 1; r < v.length; r++) {
    const t = c.tgl >= 0 ? fmtTgl_(v[r][c.tgl]) : '';
    if (t) tgl = t;
    const a = str_(v[r][c.admin], 60).toUpperCase();
    if (!a || a === 'ADMIN' || !tgl) continue;
    const e = { id: id_('e'), tgl: tgl, admin: a, divisi: guessDiv_(a), ket: c.ket >= 0 ? str_(v[r][c.ket], 200) : '', oleh: 'impor', diubah: now_() };
    NUMS.forEach(k => e[k] = c[k] >= 0 ? num(v[r][c[k]]) : 0);
    if (!NUMS.some(k => e[k])) continue;
    if (existing.has(tgl + '|' + a)) { skip++; continue; }
    existing.add(tgl + '|' + a);
    rows.push(e);
    if (!adminNames.has(a)) { adminNames.add(a); newAdm.push({ id: id_('a'), nama: a, divisi: e.divisi, aktif: true, username: '' }); }
    if (!divs.has(e.divisi)) { divs.add(e.divisi); newDiv.push({ nama: e.divisi }); }
  }
  append_('LAP', rows); append_('ADM', newAdm); append_('DIV', newDiv);
  return rows.length + ' laporan diimpor, ' + newAdm.length + ' admin baru, ' + skip + ' dilewati (sudah ada).';
}

/* ================= auth ================= */
function hash_(pw, salt) {
  let h = salt + '|' + pw, b;
  for (let i = 0; i < 300; i++) { b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h); h = Utilities.base64Encode(b) + salt; }
  return Utilities.base64Encode(b);
}
function cache_() { return CacheService.getScriptCache(); }
function userBy_(u) { return read_('USR').find(x => String(x.username).toLowerCase() === String(u).toLowerCase()); }
function auth_(token, min) {
  const u = token && cache_().get('s_' + token);
  if (!u) throw new Error('Sesi berakhir, silakan masuk lagi');
  const user = userBy_(u);
  if (!user || !bool_(user.aktif)) { cache_().remove('s_' + token); throw new Error('Sesi berakhir, silakan masuk lagi'); }
  if ((LEVEL[user.role] || 0) < min) throw new Error('Peran Anda tidak boleh melakukan ini');
  cache_().put('s_' + token, user.username, SESSION_SECONDS);
  return user;
}
function publicUser_(u) { return { username: u.username, nama: u.nama, role: u.role, aktif: bool_(u.aktif) }; }

/* ================= web app ================= */
function doGet() { return json_({ ok: true, app: 'laporan-penghasilan' }); }
function doPost(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = { ok: true, data: handle_(req) };
  } catch (err) { out = { ok: false, error: String(err && err.message || err) }; }
  return json_(out);
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

const WRITES = ['saveEntry', 'deleteEntry', 'importEntries', 'saveConfig', 'addDivisi', 'removeDivisi', 'saveAdmin', 'deleteAdmin', 'saveUser', 'deleteUser', 'changePassword'];
function handle_(q) {
  if (!ss_().getSheetByName(SH.USR)) setup();
  if (!cache_().get('hdr_v2')) { Object.keys(SH).forEach(ensureHeader_); cache_().put('hdr_v2', '1', 21600); }
  if (q.action === 'login') return login_(q);
  if (q.action === 'logout') { if (q.token) cache_().remove('s_' + q.token); return true; }
  const lock = WRITES.indexOf(q.action) >= 0 ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(20000);
  try { return route_(q); } finally { if (lock) lock.releaseLock(); }
}

function login_(q) {
  const u = str_(q.username, 30).toLowerCase(), key = 'f_' + u, fails = Number(cache_().get(key) || 0);
  if (fails >= 5) throw new Error('Terlalu banyak percobaan. Coba lagi 5 menit lagi.');
  const user = userBy_(u);
  if (!user || !bool_(user.aktif) || hash_(String(q.password || ''), user.salt) !== user.hash) {
    cache_().put(key, String(fails + 1), 300);
    throw new Error('Username atau password salah');
  }
  cache_().remove(key);
  const token = Utilities.getUuid() + Utilities.getUuid();
  cache_().put('s_' + token, user.username, SESSION_SECONDS);
  return { token: token, me: publicUser_(user) };
}

function route_(q) {
  switch (q.action) {
    case 'bootstrap': {
      const me = auth_(q.token, 0), lvl = LEVEL[me.role] || 0;
      const cfg = {}; read_('CFG').forEach(r => cfg[r.key] = r.value);
      return {
        me: publicUser_(me),
        cfg: { title: cfg.title || 'Laporan Penghasilan', subtitle: cfg.subtitle || '' },
        divisi: read_('DIV').map(d => String(d.nama)),
        admins: read_('ADM').map(a => ({ id: String(a.id), nama: String(a.nama), divisi: String(a.divisi), aktif: bool_(a.aktif), username: String(a.username || '') })),
        entries: read_('LAP').map(e => {
          const o = { id: String(e.id), tgl: fmtTgl_(e.tgl), admin: String(e.admin), divisi: String(e.divisi), oleh: String(e.oleh || '') };
          Object.keys(TEXTS).forEach(k => o[k] = String(e[k] === undefined || e[k] === null ? '' : e[k]));
          NUMS.forEach(k => o[k] = Number(e[k]) || 0); return o;
        }).filter(e => e.tgl && e.admin),
        users: lvl >= 2 ? read_('USR').map(publicUser_) : read_('USR').map(u => ({ username: u.username, nama: u.nama }))
      };
    }
    case 'saveEntry': {
      const me = auth_(q.token, 1), e = cleanEntry_(q.entry || {});
      e.oleh = me.username; e.diubah = now_();
      if (e.id) {
        const row = read_('LAP').find(x => String(x.id) === e.id);
        if (!row) throw new Error('Laporan tidak ditemukan (mungkin sudah dihapus)');
        update_('LAP', row._r, e);
      } else { e.id = id_('e'); append_('LAP', [e]); }
      return e;
    }
    case 'deleteEntry': {
      auth_(q.token, 1);
      const row = read_('LAP').find(x => String(x.id) === String(q.id));
      if (row) delete_('LAP', row._r);
      return true;
    }
    case 'importEntries': {
      const me = auth_(q.token, 1), list = (q.entries || []).slice(0, 2000).map(cleanEntry_);
      list.forEach(e => { e.id = id_('e'); e.oleh = me.username; e.diubah = now_(); });
      append_('LAP', list);
      return list.length;
    }
    case 'saveConfig': {
      auth_(q.token, 2);
      const title = str_(q.title, 60) || 'Laporan Penghasilan', sub = str_(q.subtitle, 80), rows = read_('CFG');
      [['title', title], ['subtitle', sub]].forEach(([k, v]) => {
        const r = rows.find(x => x.key === k);
        if (r) update_('CFG', r._r, { key: k, value: v }); else append_('CFG', [{ key: k, value: v }]);
      });
      return true;
    }
    case 'addDivisi': {
      auth_(q.token, 2);
      const n = str_(q.nama, 30).toUpperCase();
      if (!n) throw new Error('Nama divisi kosong');
      if (read_('DIV').some(d => d.nama === n)) throw new Error('Divisi ' + n + ' sudah ada');
      append_('DIV', [{ nama: n }]); return true;
    }
    case 'removeDivisi': {
      auth_(q.token, 2);
      const n = str_(q.nama, 30), used = read_('ADM').filter(a => a.divisi === n).length;
      if (used) throw new Error('Masih ada ' + used + ' admin di divisi ' + n + '. Pindahkan dulu.');
      const r = read_('DIV').find(d => d.nama === n); if (r) delete_('DIV', r._r);
      return true;
    }
    case 'saveAdmin': {
      auth_(q.token, 2);
      const a = q.admin || {}, nama = str_(a.nama, 60).toUpperCase();
      if (!nama) throw new Error('Nama admin kosong');
      const all = read_('ADM');
      if (all.some(x => x.nama === nama && String(x.id) !== String(a.id || ''))) throw new Error('Admin ' + nama + ' sudah ada');
      const o = { id: str_(a.id, 40), nama: nama, divisi: str_(a.divisi, 30).toUpperCase() || guessDiv_(nama), aktif: a.aktif !== false, username: str_(a.username, 30).toLowerCase() };
      if (o.username) all.forEach(x => { if (String(x.username) === o.username && String(x.id) !== o.id) { x.username = ''; update_('ADM', x._r, x); } });
      let renamed = 0;
      if (o.id) {
        const row = all.find(x => String(x.id) === o.id);
        if (!row) throw new Error('Admin tidak ditemukan');
        if (row.nama !== nama) {
          const s = sheet_('LAP'), v = s.getDataRange().getValues(), ci = COLS.LAP.indexOf('admin');
          for (let r = 1; r < v.length; r++) if (v[r][ci] === row.nama) { s.getRange(r + 1, ci + 1).setValue(safe_(nama)); renamed++; }
        }
        update_('ADM', row._r, o);
      } else { o.id = id_('a'); append_('ADM', [o]); }
      return { admin: o, renamed: renamed };
    }
    case 'deleteAdmin': {
      auth_(q.token, 2);
      const r = read_('ADM').find(x => String(x.id) === String(q.id)); if (r) delete_('ADM', r._r);
      return true;
    }
    case 'saveUser': {
      const me = auth_(q.token, 2), u = q.user || {}, users = read_('USR');
      const username = str_(u.username, 30).toLowerCase();
      if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new Error('Username 3–30 karakter: huruf kecil, angka, titik, garis bawah, atau strip');
      const role = LEVEL.hasOwnProperty(u.role) ? u.role : 'kontributor';
      const row = users.find(x => String(x.username).toLowerCase() === username);
      const isOwner = me.role === 'pemilik';
      if (!isOwner && (role === 'pemilik' || (row && row.role === 'pemilik'))) throw new Error('Hanya pemilik yang bisa mengatur akun pemilik');
      if (u.isNew && row) throw new Error('Username ' + username + ' sudah dipakai');
      const pw = String(u.password || '');
      if (pw && pw.length < 6) throw new Error('Password minimal 6 karakter');
      const o = row ? Object.assign({}, row) : { username: username, salt: Utilities.getUuid(), hash: '' };
      o.nama = str_(u.nama, 60) || username; o.role = role; o.aktif = u.aktif !== false;
      if (pw) { o.salt = Utilities.getUuid(); o.hash = hash_(pw, o.salt); }
      if (!row && !pw) throw new Error('Akun baru perlu password');
      if (row && row.role === 'pemilik' && (o.role !== 'pemilik' || !o.aktif)) {
        const owners = users.filter(x => x.role === 'pemilik' && bool_(x.aktif)).length;
        if (owners <= 1) throw new Error('Harus ada minimal satu pemilik yang aktif');
      }
      if (row) update_('USR', row._r, o); else append_('USR', [o]);
      return publicUser_(o);
    }
    case 'deleteUser': {
      const me = auth_(q.token, 2), users = read_('USR'), username = str_(q.username, 30).toLowerCase();
      if (username === String(me.username).toLowerCase()) throw new Error('Tidak bisa menghapus akun sendiri');
      const row = users.find(x => String(x.username).toLowerCase() === username);
      if (!row) return true;
      if (row.role === 'pemilik' && me.role !== 'pemilik') throw new Error('Hanya pemilik yang bisa menghapus akun pemilik');
      delete_('USR', row._r);
      read_('ADM').forEach(a => { if (String(a.username) === username) { a.username = ''; update_('ADM', a._r, a); } });
      return true;
    }
    case 'changePassword': {
      const me = auth_(q.token, 0);
      if (hash_(String(q.old || ''), me.salt) !== me.hash) throw new Error('Password lama salah');
      const pw = String(q.password || '');
      if (pw.length < 6) throw new Error('Password baru minimal 6 karakter');
      me.salt = Utilities.getUuid(); me.hash = hash_(pw, me.salt);
      update_('USR', me._r, me);
      return true;
    }
  }
  throw new Error('Aksi tidak dikenal: ' + q.action);
}

function cleanEntry_(e) {
  const tgl = fmtTgl_(e.tgl);
  if (!tgl) throw new Error('Tanggal tidak valid');
  const admin = str_(e.admin, 60).toUpperCase();
  if (!admin) throw new Error('Admin wajib diisi');
  const o = { id: str_(e.id, 40), tgl: tgl, admin: admin, divisi: str_(e.divisi, 30).toUpperCase() || guessDiv_(admin) };
  Object.keys(TEXTS).forEach(k => o[k] = str_(e[k], TEXTS[k]));
  if (o.hp && /^\d/.test(o.hp)) o.hp = "'" + o.hp; // simpan sebagai teks agar angka 0 di depan tidak hilang
  if (o.resi && /^\d+$/.test(o.resi)) o.resi = "'" + o.resi;
  NUMS.forEach(k => o[k] = Math.max(0, Math.round(Number(e[k]) || 0)));
  if (o.harga) o.omset = Math.max(0, o.harga - o.diskon);
  return o;
}
