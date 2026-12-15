#!/usr/bin/env node
/**
 * Laporan Penghasilan — server untuk VPS (Node.js 22+, tanpa paket tambahan).
 * Database: SQLite (node:sqlite). API sama dengan Code.gs: POST /api {action, token, ...}.
 *
 * Variabel lingkungan:
 *   PORT=3000  HOST=127.0.0.1  DB_PATH=/var/lib/laporan-penghasilan/data.db
 *   INDEX_PATH=../index.html   ADMIN_PASSWORD=... (hanya dipakai saat database baru dibuat)
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.db');
const INDEX_PATH = process.env.INDEX_PATH || path.join(__dirname, '..', 'index.html');
const SESSION_MS = 12 * 3600 * 1000;           // sesi 12 jam, diperpanjang tiap aktivitas
const LEVEL = { pembaca: 0, kontributor: 1, editor: 2, pemilik: 3 };
const NUMS = ['omset', 'hpp', 'iklan', 'bonus', 'chat', 'closing', 'harga', 'diskon', 'ongkir', 'cbongkir', 'cod', 'retur'];
const TEXTS = { ket: 200, pembeli: 80, hp: 30, platform: 40, kirim: 40, resi: 60 };
const DEFAULT_DIVISI = ['RUMAH', 'PLAT', 'ABAYA', 'SHOPEE', 'LABEL', 'AI', 'LAINNYA'];

/* ================= database ================= */
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS laporan (
  id TEXT PRIMARY KEY, tgl TEXT NOT NULL, admin TEXT NOT NULL, divisi TEXT NOT NULL DEFAULT '',
  ${NUMS.map(n => `${n} INTEGER NOT NULL DEFAULT 0`).join(', ')},
  ${Object.keys(TEXTS).map(t => `${t} TEXT NOT NULL DEFAULT ''`).join(', ')},
  oleh TEXT NOT NULL DEFAULT '', diubah TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS laporan_tgl ON laporan(tgl);
CREATE TABLE IF NOT EXISTS admins (id TEXT PRIMARY KEY, nama TEXT NOT NULL UNIQUE, divisi TEXT NOT NULL DEFAULT '', aktif INTEGER NOT NULL DEFAULT 1, username TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS divisi (nama TEXT PRIMARY KEY, urut INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, nama TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'kontributor', hash TEXT NOT NULL, aktif INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, username TEXT NOT NULL, expires INTEGER NOT NULL);`);

const q = (sql) => db.prepare(sql);
const tx = (fn) => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(pw), salt, 32, { N: 16384, r: 8, p: 1 });
  return 's1$' + salt.toString('base64') + '$' + key.toString('base64');
}
function checkPw(pw, stored) {
  const [alg, s, k] = String(stored).split('$');
  if (alg !== 's1' || !s || !k) return false;
  const key = crypto.scryptSync(String(pw), Buffer.from(s, 'base64'), 32, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(k, 'base64');
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}

// isi awal saat database masih kosong
if (!q('SELECT COUNT(*) n FROM users').get().n) {
  const pw = process.env.ADMIN_PASSWORD || 'admin123';
  q('INSERT INTO users (username,nama,role,hash,aktif) VALUES (?,?,?,?,1)').run('admin', 'Pemilik', 'pemilik', hashPw(pw));
  console.log(`[setup] akun pemilik dibuat: admin / ${process.env.ADMIN_PASSWORD ? '(password dari ADMIN_PASSWORD)' : 'admin123 — segera ganti'}`);
}
if (!q('SELECT COUNT(*) n FROM divisi').get().n) DEFAULT_DIVISI.forEach((d, i) => q('INSERT INTO divisi (nama,urut) VALUES (?,?)').run(d, i));
if (!q("SELECT COUNT(*) n FROM config WHERE key='title'").get().n) q("INSERT INTO config (key,value) VALUES ('title','Laporan Penghasilan'),('subtitle','')").run();

/* ================= helper ================= */
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const int = (v) => Math.max(0, Math.round(Number(v) || 0));
const newId = (p) => p + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const nowIso = () => new Date().toISOString();
function fmtTgl(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
function guessDiv(nama) {
  const m = String(nama).match(/\(([^)]+)\)\s*$/);
  if (m) return m[1].trim().toUpperCase();
  return /\bAI$/i.test(nama) ? 'AI' : 'LAINNYA';
}
class ApiError extends Error {}
const fail = (msg) => { throw new ApiError(msg); };

function cleanEntry(e) {
  const tgl = fmtTgl(e.tgl); if (!tgl) fail('Tanggal tidak valid');
  const admin = str(e.admin, 60).toUpperCase(); if (!admin) fail('Admin wajib diisi');
  const o = { id: str(e.id, 40), tgl, admin, divisi: str(e.divisi, 30).toUpperCase() || guessDiv(admin) };
  for (const [k, max] of Object.entries(TEXTS)) o[k] = str(e[k], max);
  for (const k of NUMS) o[k] = int(e[k]);
  if (o.harga) o.omset = Math.max(0, o.harga - o.diskon);
  return o;
}
const LAP_COLS = ['id', 'tgl', 'admin', 'divisi', ...NUMS, ...Object.keys(TEXTS), 'oleh', 'diubah'];
const insLap = q(`INSERT OR REPLACE INTO laporan (${LAP_COLS.join(',')}) VALUES (${LAP_COLS.map(() => '?').join(',')})`);
const putLap = (o) => insLap.run(...LAP_COLS.map(c => o[c] ?? (NUMS.includes(c) ? 0 : '')));
const publicUser = (u) => ({ username: u.username, nama: u.nama, role: u.role, aktif: !!u.aktif });
const ownerCount = () => q("SELECT COUNT(*) n FROM users WHERE role='pemilik' AND aktif=1").get().n;

/* ================= sesi & login ================= */
const fails = new Map(); // username -> {n, until}
function login(b, ip) {
  const u = str(b.username, 30).toLowerCase(), key = u + '|' + ip, f = fails.get(key);
  if (f && f.until > Date.now() && f.n >= 5) fail('Terlalu banyak percobaan. Coba lagi 5 menit lagi.');
  const user = q('SELECT * FROM users WHERE username=?').get(u);
  if (!user || !user.aktif || !checkPw(String(b.password || ''), user.hash)) {
    const n = (f && f.until > Date.now() ? f.n : 0) + 1;
    fails.set(key, { n, until: Date.now() + 5 * 60 * 1000 });
    fail('Username atau password salah');
  }
  fails.delete(key);
  const token = crypto.randomBytes(32).toString('base64url');
  q('INSERT INTO sessions (token,username,expires) VALUES (?,?,?)').run(token, user.username, Date.now() + SESSION_MS);
  return { token, me: publicUser(user) };
}
function auth(token, min) {
  const s = token && q('SELECT * FROM sessions WHERE token=?').get(String(token));
  if (!s || s.expires < Date.now()) fail('Sesi berakhir, silakan masuk lagi');
  const user = q('SELECT * FROM users WHERE username=?').get(s.username);
  if (!user || !user.aktif) { q('DELETE FROM sessions WHERE token=?').run(s.token); fail('Sesi berakhir, silakan masuk lagi'); }
  if ((LEVEL[user.role] || 0) < min) fail('Peran Anda tidak boleh melakukan ini');
  q('UPDATE sessions SET expires=? WHERE token=?').run(Date.now() + SESSION_MS, s.token);
  return user;
}
setInterval(() => { q('DELETE FROM sessions WHERE expires<?').run(Date.now()); for (const [k, v] of fails) if (v.until < Date.now()) fails.delete(k); }, 3600 * 1000).unref();

/* ================= aksi API ================= */
function bootstrap(me) {
  const cfg = Object.fromEntries(q('SELECT key,value FROM config').all().map(r => [r.key, r.value]));
  const lvl = LEVEL[me.role] || 0;
  return {
    me: publicUser(me),
    cfg: { title: cfg.title || 'Laporan Penghasilan', subtitle: cfg.subtitle || '' },
    divisi: q('SELECT nama FROM divisi ORDER BY urut, nama').all().map(r => r.nama),
    admins: q('SELECT * FROM admins ORDER BY nama').all().map(a => ({ ...a, aktif: !!a.aktif })),
    entries: q('SELECT * FROM laporan ORDER BY tgl, admin').all().map(e => { const o = { ...e }; delete o.diubah; return o; }),
    users: lvl >= 2 ? q('SELECT * FROM users ORDER BY username').all().map(publicUser) : q('SELECT username,nama FROM users ORDER BY username').all().map(u => ({ ...u }))
  };
}

const actions = {
  bootstrap: (b) => bootstrap(auth(b.token, 0)),
  logout: (b) => { if (b.token) q('DELETE FROM sessions WHERE token=?').run(String(b.token)); return true; },

  saveEntry(b) {
    const me = auth(b.token, 1), e = cleanEntry(b.entry || {});
    e.oleh = me.username; e.diubah = nowIso();
    if (e.id) { if (!q('SELECT 1 FROM laporan WHERE id=?').get(e.id)) fail('Laporan tidak ditemukan (mungkin sudah dihapus)'); }
    else e.id = newId('e');
    putLap(e); return e;
  },
  deleteEntry(b) { auth(b.token, 1); q('DELETE FROM laporan WHERE id=?').run(str(b.id, 40)); return true; },
  importEntries(b) {
    const me = auth(b.token, 1), list = (Array.isArray(b.entries) ? b.entries : []).slice(0, 5000).map(cleanEntry);
    tx(() => list.forEach(e => { e.id = newId('e'); e.oleh = me.username; e.diubah = nowIso(); putLap(e); }));
    return list.length;
  },

  saveConfig(b) {
    auth(b.token, 2);
    const up = q('INSERT INTO config (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    up.run('title', str(b.title, 60) || 'Laporan Penghasilan'); up.run('subtitle', str(b.subtitle, 80));
    return true;
  },
  addDivisi(b) {
    auth(b.token, 2);
    const n = str(b.nama, 30).toUpperCase(); if (!n) fail('Nama divisi kosong');
    if (q('SELECT 1 FROM divisi WHERE nama=?').get(n)) fail('Divisi ' + n + ' sudah ada');
    q('INSERT INTO divisi (nama,urut) VALUES (?, (SELECT COALESCE(MAX(urut),0)+1 FROM divisi))').run(n); return true;
  },
  removeDivisi(b) {
    auth(b.token, 2);
    const n = str(b.nama, 30), used = q('SELECT COUNT(*) n FROM admins WHERE divisi=?').get(n).n;
    if (used) fail(`Masih ada ${used} admin di divisi ${n}. Pindahkan dulu.`);
    q('DELETE FROM divisi WHERE nama=?').run(n); return true;
  },

  saveAdmin(b) {
    auth(b.token, 2);
    const a = b.admin || {}, nama = str(a.nama, 60).toUpperCase(); if (!nama) fail('Nama admin kosong');
    const id = str(a.id, 40);
    const dup = q('SELECT id FROM admins WHERE nama=?').get(nama);
    if (dup && dup.id !== id) fail('Admin ' + nama + ' sudah ada');
    const o = { id, nama, divisi: str(a.divisi, 30).toUpperCase() || guessDiv(nama), aktif: a.aktif === false ? 0 : 1, username: str(a.username, 30).toLowerCase() };
    let renamed = 0;
    tx(() => {
      if (o.username) q('UPDATE admins SET username=\'\' WHERE username=? AND id<>?').run(o.username, o.id);
      if (o.id) {
        const row = q('SELECT * FROM admins WHERE id=?').get(o.id); if (!row) fail('Admin tidak ditemukan');
        if (row.nama !== nama) renamed = Number(q('UPDATE laporan SET admin=? WHERE admin=?').run(nama, row.nama).changes);
        q('UPDATE admins SET nama=?,divisi=?,aktif=?,username=? WHERE id=?').run(o.nama, o.divisi, o.aktif, o.username, o.id);
      } else { o.id = newId('a'); q('INSERT INTO admins (id,nama,divisi,aktif,username) VALUES (?,?,?,?,?)').run(o.id, o.nama, o.divisi, o.aktif, o.username); }
    });
    return { admin: { ...o, aktif: !!o.aktif }, renamed };
  },
  deleteAdmin(b) { auth(b.token, 2); q('DELETE FROM admins WHERE id=?').run(str(b.id, 40)); return true; },

  saveUser(b) {
    const me = auth(b.token, 2), u = b.user || {};
    const username = str(u.username, 30).toLowerCase();
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) fail('Username 3–30 karakter: huruf kecil, angka, titik, garis bawah, atau strip');
    const role = Object.hasOwn(LEVEL, u.role) ? u.role : 'kontributor';
    const row = q('SELECT * FROM users WHERE username=?').get(username), isOwner = me.role === 'pemilik';
    if (!isOwner && (role === 'pemilik' || (row && row.role === 'pemilik'))) fail('Hanya pemilik yang bisa mengatur akun pemilik');
    if (u.isNew && row) fail('Username ' + username + ' sudah dipakai');
    const pw = String(u.password || '');
    if (pw && pw.length < 6) fail('Password minimal 6 karakter');
    if (!row && !pw) fail('Akun baru perlu password');
    const aktif = u.aktif === false ? 0 : 1, nama = str(u.nama, 60) || username;
    if (row && row.role === 'pemilik' && row.aktif && (role !== 'pemilik' || !aktif) && ownerCount() <= 1) fail('Harus ada minimal satu pemilik yang aktif');
    if (row) {
      q('UPDATE users SET nama=?,role=?,aktif=?,hash=? WHERE username=?').run(nama, role, aktif, pw ? hashPw(pw) : row.hash, username);
      if (!aktif || pw) q('DELETE FROM sessions WHERE username=? AND token<>?').run(username, String(b.token));
    } else q('INSERT INTO users (username,nama,role,hash,aktif) VALUES (?,?,?,?,?)').run(username, nama, role, hashPw(pw), aktif);
    return publicUser({ username, nama, role, aktif });
  },
  deleteUser(b) {
    const me = auth(b.token, 2), username = str(b.username, 30).toLowerCase();
    if (username === me.username) fail('Tidak bisa menghapus akun sendiri');
    const row = q('SELECT * FROM users WHERE username=?').get(username); if (!row) return true;
    if (row.role === 'pemilik' && me.role !== 'pemilik') fail('Hanya pemilik yang bisa menghapus akun pemilik');
    tx(() => { q('DELETE FROM users WHERE username=?').run(username); q('DELETE FROM sessions WHERE username=?').run(username); q("UPDATE admins SET username='' WHERE username=?").run(username); });
    return true;
  },
  changePassword(b) {
    const me = auth(b.token, 0);
    if (!checkPw(String(b.old || ''), me.hash)) fail('Password lama salah');
    const pw = String(b.password || ''); if (pw.length < 6) fail('Password baru minimal 6 karakter');
    q('UPDATE users SET hash=? WHERE username=?').run(hashPw(pw), me.username);
    q('DELETE FROM sessions WHERE username=? AND token<>?').run(me.username, String(b.token));
    return true;
  },

  /** Pindahkan data dari server lama (Apps Script). Hanya pemilik. */
  importAll(b) {
    auth(b.token, 3);
    const d = b.data || {}, entries = Array.isArray(d.entries) ? d.entries : [], admins = Array.isArray(d.admins) ? d.admins : [], divs = Array.isArray(d.divisi) ? d.divisi : [];
    if (entries.length > 200000) fail('Data terlalu besar');
    const cleaned = entries.map(e => { const o = cleanEntry(e); o.id = str(e.id, 40) || newId('e'); o.oleh = str(e.oleh, 30) || 'impor'; o.diubah = nowIso(); return o; });
    let nAdm = 0, nDiv = 0;
    tx(() => {
      if (b.replace) { db.exec('DELETE FROM laporan; DELETE FROM admins;'); }
      cleaned.forEach(putLap);
      divs.map(x => str(x, 30).toUpperCase()).filter(Boolean).forEach((n, i) => { nDiv += Number(q('INSERT OR IGNORE INTO divisi (nama,urut) VALUES (?,?)').run(n, 100 + i).changes); });
      for (const a of admins) {
        const nama = str(a.nama, 60).toUpperCase(); if (!nama) continue;
        nAdm += Number(q('INSERT OR IGNORE INTO admins (id,nama,divisi,aktif,username) VALUES (?,?,?,?,?)').run(str(a.id, 40) || newId('a'), nama, str(a.divisi, 30).toUpperCase() || guessDiv(nama), a.aktif === false ? 0 : 1, '').changes);
      }
      if (d.cfg && d.cfg.title) q("INSERT INTO config (key,value) VALUES ('title',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(str(d.cfg.title, 60));
      if (d.cfg && typeof d.cfg.subtitle === 'string') q("INSERT INTO config (key,value) VALUES ('subtitle',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(str(d.cfg.subtitle, 80));
    });
    return { entries: cleaned.length, admins: nAdm, divisi: nDiv };
  }
};

/* ================= HTTP ================= */
let indexCache = null, indexMtime = 0;
function indexHtml() {
  const st = fs.statSync(INDEX_PATH);
  if (!indexCache || st.mtimeMs !== indexMtime) {
    indexMtime = st.mtimeMs;
    indexCache = fs.readFileSync(INDEX_PATH, 'utf8').replace(/^const API_URL='[^']*';/m, "const API_URL='/api';");
  }
  return indexCache;
}
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};
function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SEC_HEADERS });
  res.end(body);
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    try { return send(res, 200, indexHtml(), 'text/html; charset=utf-8'); } catch (e) { return send(res, 500, 'index.html tidak ditemukan', 'text/plain'); }
  }
  if (req.method === 'GET' && url.pathname === '/healthz') return send(res, 200, JSON.stringify({ ok: true }), 'application/json');
  if (url.pathname !== '/api') return send(res, 404, 'Tidak ditemukan', 'text/plain; charset=utf-8');
  if (req.method === 'GET') return send(res, 200, JSON.stringify({ ok: true, app: 'laporan-penghasilan' }), 'application/json');
  if (req.method !== 'POST') return send(res, 405, '', 'text/plain');
  let size = 0; const chunks = [];
  req.on('data', c => { size += c.length; if (size > 64 * 1024 * 1024) { req.destroy(); } else chunks.push(c); });
  req.on('end', () => {
    let out;
    try {
      const b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const ip = String(req.headers['x-real-ip'] || req.socket.remoteAddress || '');
      if (b.action === 'login') out = { ok: true, data: login(b, ip) };
      else if (Object.hasOwn(actions, b.action)) out = { ok: true, data: actions[b.action](b) };
      else fail('Aksi tidak dikenal: ' + b.action);
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(new Date().toISOString(), e);
      out = { ok: false, error: e instanceof ApiError ? e.message : (e instanceof SyntaxError ? 'Permintaan tidak valid' : 'Terjadi kesalahan di server') };
    }
    send(res, 200, JSON.stringify(out), 'application/json; charset=utf-8');
  });
});
server.listen(PORT, HOST, () => console.log(`Laporan Penghasilan berjalan di http://${HOST}:${PORT} (db: ${DB_PATH})`));
const stop = () => { server.close(); try { db.close(); } catch {} process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
