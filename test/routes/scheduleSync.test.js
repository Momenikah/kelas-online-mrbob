const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { PGlite } = require('@electric-sql/pglite');
let db, server, base;
let sheetResponse;
let fetches = 0;
const actualFetch = global.fetch;
const previousUrl = process.env.SCHEDULE_SOURCE_URL;
const databasePath = require.resolve('../../src/config/database');
require.cache[databasePath] = { id: databasePath, filename: databasePath, loaded: true, exports: {
  query: (sql, params) => db.query(sql, params),
  pool: { connect: async () => ({ query: (sql, params) => db.query(sql, params), release() {} }) },
} };
const sync = require('../../src/utils/scheduleSheetSync');
const row = (extra = {}) => ({ email: 'member@test.local', nama_lengkap: 'Member', program: 'Speaking', periode: '20 Oktober 2026', jam_belajar: '10:00 - 11:00', tutor: 'Tutor', status_booked: 'booked', ...extra });

before(async () => {
  db = new PGlite();
  const schema = fs.readFileSync(path.resolve('migrations/init.sql'), 'utf8');
  for (const name of ['users', 'programs', 'schedules', 'schedule_members', 'presences']) {
    await db.exec(schema.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([\\s\\S]*?\\n\\);`))[0]);
  }
  await db.exec(`ALTER TABLE presences ADD COLUMN source TEXT;
    INSERT INTO users (id,name,email,password,role) VALUES (1,'Tutor','tutor@test.local','x','tutor'),(2,'Member','member@test.local','x','member'),(3,'Admin','admin@test.local','x','admin');
    INSERT INTO programs (id,name) VALUES (1,'Speaking');`);
  await sync.ensureScheduleSyncSchema();
  process.env.SCHEDULE_SOURCE_URL = 'https://sheet.invalid/exec';
  global.fetch = async url => {
    assert.equal(String(url), process.env.SCHEDULE_SOURCE_URL);
    fetches += 1;
    return sheetResponse();
  };
  const app = express();
  app.set('view engine', 'ejs'); app.set('views', path.resolve('src/views'));
  app.use(express.urlencoded({ extended: true }));
  app.use((req, res, next) => {
    const id = Number(req.headers['x-test-user']);
    req.session = { user: id ? { id } : null };
    req.flash = () => [];
    next();
  });
  app.use(require('../../src/middleware/security').sameOrigin);
  app.use('/admin', require('../../src/routes/admin'));
  await new Promise((resolve, reject) => { server = app.listen(0, '127.0.0.1', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  await db.exec('TRUNCATE schedules, schedule_members, presences, schedule_sync_runs RESTART IDENTITY CASCADE');
  sheetResponse = async () => new Response(JSON.stringify({ ok: true, rows: [row()] }));
  fetches = 0;
});
after(async () => {
  global.fetch = actualFetch;
  if (previousUrl === undefined) delete process.env.SCHEDULE_SOURCE_URL; else process.env.SCHEDULE_SOURCE_URL = previousUrl;
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) await db.close();
});
const request = (url, user = 3, method = 'GET') => actualFetch(base + url, { method, redirect: 'manual', headers: { 'X-Test-User': String(user), Origin: base } });
const schedules = async () => (await db.query('SELECT id,status,title FROM schedules ORDER BY id')).rows;

test('manual POST returns while fetching; concurrent manual/auto calls join one job', async () => {
  let release;
  sheetResponse = () => new Promise(resolve => { release = () => resolve(new Response(JSON.stringify({ rows: [row()] }))); });
  const response = await request('/admin/schedule-sync', 3, 'POST');
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/admin/schedule-import');
  const state = await request('/admin/schedule-sync/status');
  assert.equal(state.headers.get('cache-control'), 'no-store');
  assert.equal((await state.json()).running, true);
  assert.equal((await request('/admin/schedule-sync', 3, 'POST')).status, 302);
  const waiting = sync.syncSchedulesFromSheet({ triggeredBy: 'auto' });
  assert.equal(fetches, 1);
  release();
  const result = await waiting;
  assert.equal(result.ok, true); assert.equal(result.added, 1);
  const done = await (await request('/admin/schedule-sync/status')).json();
  assert.equal(done.running, false); assert.equal(done.result.totalRows, 1);
  assert.equal((await schedules()).length, 1);
  assert.equal((await db.query('SELECT * FROM schedule_sync_runs')).rows.length, 1);
  assert.equal((await db.query('SELECT * FROM presences')).rows.length, 1);
});

test('status and trigger routes require admin access', async () => {
  for (const [url, method] of [['/admin/schedule-sync/status', 'GET'], ['/admin/schedule-sync', 'POST']]) {
    assert.equal((await request(url, 0, method)).status, 302);
    assert.equal((await request(url, 2, method)).status, 403);
  }
  assert.equal(fetches, 0);
});

test('bad upstream responses leave existing schedules unchanged and record failure', async () => {
  await sync.syncSchedulesFromSheet();
  const original = await schedules();
  sheetResponse = async () => new Response(JSON.stringify({ ok: false, error: 'private upstream error' }));
  const result = await sync.syncSchedulesFromSheet();
  assert.equal(result.ok, false);
  assert.deepEqual(await schedules(), original);
  assert.equal(sync.getScheduleSyncStatus().running, false);
  assert.equal((await sync.getLastSyncRun()).ok, false);
  assert.ok(!JSON.stringify(sync.getScheduleSyncStatus()).includes('private upstream error'));
});

test('validation failures suppress cancellation; complete snapshots still cancel vanished rows', async () => {
  await sync.syncSchedulesFromSheet();
  sheetResponse = async () => new Response(JSON.stringify({ rows: [row({ email: 'other@test.local', jam_belajar: '11:00 - 12:00' }), row({ tutor: 'Unknown Teacher' })] }));
  const partial = await sync.syncSchedulesFromSheet();
  assert.equal(partial.ok, true); assert.equal(partial.errorCount, 1); assert.equal(partial.cancelled, 0);
  assert.ok((await schedules()).every(s => s.status === 'upcoming'));
  sheetResponse = async () => new Response(JSON.stringify({ rows: [row({ email: 'other@test.local', jam_belajar: '11:00 - 12:00' })] }));
  const complete = await sync.syncSchedulesFromSheet();
  assert.equal(complete.cancelled, 1);
  assert.equal((await schedules())[0].status, 'cancelled');
});

test('empty snapshots never mass-cancel schedules', async () => {
  await sync.syncSchedulesFromSheet();
  sheetResponse = async () => new Response(JSON.stringify({ rows: [] }));
  const result = await sync.syncSchedulesFromSheet();
  assert.equal(result.cancelled, 0);
  assert.equal((await schedules())[0].status, 'upcoming');
});

test('transaction errors roll back writes, reset counters, and allow a later sync', async () => {
  sheetResponse = async () => new Response(JSON.stringify({ rows: [row(), row({ email: 'other@test.local', jam_belajar: '11:00 - 12:00', paket: 'x'.repeat(300) })] }));
  const failed = await sync.syncSchedulesFromSheet();
  assert.equal(failed.ok, false); assert.equal(failed.added, 0); assert.deepEqual(await schedules(), []);
  assert.equal(sync.getScheduleSyncStatus().running, false);
  sheetResponse = async () => new Response(JSON.stringify({ rows: [row()] }));
  assert.equal((await sync.syncSchedulesFromSheet()).ok, true);
});
