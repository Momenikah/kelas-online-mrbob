// End to end helpers: a throwaway PostgreSQL database built by migrations/migrate.js, the real app booted against
// it, and a small cookie keeping client that posts forms the way a browser does.
//
// Safety: the app runs from an empty working folder with a hand built environment, so it never reads .env. It gets
// no real Meta keys, SMTP, or spreadsheet webhooks, and test/helpers/fakeOutbound.js blocks every outside call.
// The only thing read from .env is how to reach the local PostgreSQL server, to create and drop the test database.
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
const TOKEN = { adult: 'uji-kunci-adult', kids: 'uji-kunci-kids' };
const ADMIN = { email: 'admin-uji@demo.test', password: 'UjiAdmin#2026' };

const pgSettings = () => {
  const file = path.join(ROOT, '.env');
  const fromFile = fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {};
  const pick = (k, fallback) => process.env[k] || fromFile[k] || fallback;
  return { host: pick('DB_HOST', 'localhost'), port: Number(pick('DB_PORT', 5432)), user: pick('DB_USER', 'postgres'), password: pick('DB_PASSWORD', '') };
};

// Only what Node needs to run on this OS, plus the given settings.
const OS_KEYS = new Set(['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'COMSPEC']);
const childEnv = (extra) => {
  const env = {};
  for (const k of Object.keys(process.env)) if (OS_KEYS.has(k.toUpperCase())) env[k] = process.env[k];
  return { ...env, ...extra };
};
const dbEnv = (conn, name) => ({ DB_HOST: conn.host, DB_PORT: String(conn.port), DB_USER: conn.user, DB_PASSWORD: conn.password, DB_NAME: name });
const emptyDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kelasonline-uji-'));

// Schema from migrations/init.sql plus one admin. migrate.js is not used: its sample data step fails on a fresh
// database (it writes to toefl_questions, which init.sql does not create).
const createDatabase = async () => {
  const conn = pgSettings();
  const name = `kelasonline_uji_${process.pid}_${Date.now().toString(36)}`;
  const admin = new Client({ ...conn, database: 'postgres' });
  await admin.connect();
  try { await admin.query(`CREATE DATABASE "${name}"`); } finally { await admin.end(); }
  const client = new Client({ ...conn, database: name });
  const db = {
    name,
    conn,
    query: (text, params) => client.query(text, params),
    async drop() {
      await client.end().catch(() => {});
      const a = new Client({ ...conn, database: 'postgres' });
      await a.connect();
      try { await a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); } finally { await a.end(); }
    },
  };
  try {
    await client.connect();
    await client.query(fs.readFileSync(path.join(ROOT, 'migrations', 'init.sql'), 'utf8'));
    await client.query(
      "INSERT INTO users (name, email, password, role, is_active) VALUES ('Admin Uji', $1, $2, 'admin', true)",
      [ADMIN.email, await bcrypt.hash(ADMIN.password, 4)],
    );
  } catch (err) {
    await db.drop();
    throw err;
  }
  return db;
};

const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.unref();
  srv.on('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

const waitFor = async (check, ms, what) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`waktu habis menunggu ${what}`);
};

// meta: true boots the app the way production runs it (switch on, one key per pixel, no test codes).
const startApp = async ({ db, meta }) => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const env = childEnv({
    ...dbEnv(db.conn, db.name), PORT: String(port), APP_URL: url, SESSION_SECRET: 'uji-e2e',
    ...(meta ? { META_CAPI_ENABLED: 'true', META_CAPI_TOKEN_ADULT: TOKEN.adult, META_CAPI_TOKEN_KIDS: TOKEN.kids } : {}),
  });
  const child = spawn(process.execPath, ['--require', path.join(__dirname, 'fakeOutbound.js'), path.join(ROOT, 'src', 'app.js')], {
    cwd: emptyDir(), env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let exited = false;
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('exit', () => { exited = true; });
  const ready = ['Skema API integrasi siap.', 'Catalog:', 'Tabel loyalty program siap.'];
  await waitFor(() => exited || ready.every((line) => out.includes(line)), 30000, 'aplikasi siap');
  if (exited) throw new Error(`aplikasi berhenti saat mulai:\n${out}`);
  return {
    url,
    output: () => out,
    // Calls the app tried to make to the outside world, in order.
    outbound: () => out.split('\n').filter((l) => l.startsWith('UJI_KELUAR ')).map((l) => JSON.parse(l.slice(11))),
    stop: () => new Promise((resolve) => { if (exited) return resolve(); child.once('exit', resolve); child.kill(); }),
  };
};

// Runs scripts/api-client.js against the test database. Returns stdout.
const apiClientCli = async (db, args) => {
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, 'scripts', 'api-client.js'), ...args], {
    cwd: emptyDir(), env: childEnv(dbEnv(db.conn, db.name)),
  });
  return stdout;
};

// Creates an API client with the CLI and returns { id, key }.
const createKey = async (db, name, extra = []) => {
  const file = path.join(emptyDir(), 'kunci.txt');
  const out = await apiClientCli(db, ['buat', name, `--ke-berkas=${file}`, ...extra]);
  const key = fs.readFileSync(file, 'utf8').trim();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  return { id: Number(out.match(/id (\d+)/)[1]), key };
};

// A visitor with its own cookies. Forms are posted with an Origin header, like a browser on the site itself.
class Visitor {
  constructor(base) { this.base = base; this.cookies = new Map(); }

  async send(method, p, body) {
    const headers = { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (method !== 'GET') headers.Origin = this.base;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body) payload = new URLSearchParams(body);
    const res = await fetch(this.base + p, { method, headers, body: payload, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const pair = c.split(';')[0];
      const i = pair.indexOf('=');
      this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return { status: res.status, location: res.headers.get('location'), html: await res.text() };
  }

  get(p) { return this.send('GET', p); }

  post(p, body) { return this.send('POST', p, body); }
}

const api = (base, key) => async (p, { headers } = {}) => {
  const res = await fetch(`${base}/api/integrasi/v1${p}`, { headers: headers || (key ? { Authorization: `Bearer ${key}` } : {}) });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
};

// Follows nextCursor from `cursor` (null = from the start) until hasMore is false.
const walk = async (call, endpoint, cursor = null, limit = 3) => {
  const rows = [];
  let next = cursor;
  for (;;) {
    const res = await call(`/${endpoint}?limit=${limit}${next ? `&cursor=${next}` : ''}`);
    if (res.status !== 200) throw new Error(`${endpoint} ${res.status} ${JSON.stringify(res.body)}`);
    rows.push(...res.body.data);
    next = res.body.nextCursor;
    if (!res.body.hasMore) return { rows, cursor: next };
  }
};

module.exports = { ROOT, TOKEN, ADMIN, createDatabase, startApp, createKey, apiClientCli, Visitor, api, walk, waitFor };
