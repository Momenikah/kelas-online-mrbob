// Real HTTP routes, role middleware, controllers, EJS and PostgreSQL SQL/JSONB.
// PGlite runs PostgreSQL in memory; only session identity and outbound sync are fixtures.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { PGlite } = require('@electric-sql/pglite');

let db;
let server;
let base;
const synced = [];
const databasePath = require.resolve('../../src/config/database');
require.cache[databasePath] = { id: databasePath, filename: databasePath, loaded: true, exports: {
  query: (sql, params) => db.query(sql, params), pool: { end: async () => {} },
} };
const syncPath = require.resolve('../../src/utils/spreadsheetSync');
require.cache[syncPath] = { id: syncPath, filename: syncPath, loaded: true, exports: {
  syncCertificate: async id => { synced.push(id); },
} };

before(async () => {
  db = new PGlite();
  const schema = fs.readFileSync(path.resolve('migrations/init.sql'), 'utf8');
  for (const name of ['users', 'programs', 'schedules', 'schedule_members', 'presences', 'certificates']) {
    const sql = schema.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([\\s\\S]*?\\n\\);`))[0];
    await db.exec(sql);
  }
  await db.exec(`
    CREATE TABLE periods (period_start DATE, label TEXT);
    INSERT INTO users (id, name, email, password, role) VALUES
      (1, 'Tutor', 'tutor@test.local', 'x', 'tutor'),
      (2, 'Member', 'member@test.local', 'x', 'member'),
      (3, 'Other Tutor', 'other@test.local', 'x', 'tutor'),
      (4, 'Admin', 'admin@test.local', 'x', 'admin'),
      (5, 'Other Member', 'other-member@test.local', 'x', 'member');
    INSERT INTO programs (id, name) VALUES (1, 'Speaking'), (2, 'Holiday');
    INSERT INTO schedules (id, tutor_id, program_id, title, date, start_time, end_time)
      VALUES (1, 1, 1, 'Speaking', '2026-10-16', '10:00', '11:00');
    INSERT INTO schedule_members (schedule_id, member_id) VALUES (1, 2);
  `);
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.resolve('src/views'));
  app.use(express.urlencoded({ extended: true }));
  app.use((req, res, next) => {
    const identity = Number(req.headers['x-test-user']);
    const roles = { 1: 'tutor', 2: 'member', 3: 'tutor', 4: 'admin', 5: 'member' };
    req.session = { user: roles[identity] ? { id: identity, role: roles[identity] } : null };
    req.flash = (type, message) => {
      if (message) res.setHeader('X-Test-Flash', encodeURIComponent(type + ':' + message));
      return [];
    };
    res.locals.formatDate = () => '16/10/2026';
    next();
  });
  app.use(require('../../src/middleware/security').sameOrigin);
  app.use('/tutor', require('../../src/routes/tutor'));
  app.use('/admin', require('../../src/routes/admin'));
  app.use('/member', require('../../src/routes/member'));
  await new Promise((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', resolve);
    server.once('error', reject);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) await db.close();
});

const body = (extra = {}) => ({
  member_id: '2', program_id: '1', title: 'Certificate', category: 'Speaking & Career Class',
  speaking_score: '3', pronunciation_score: '3.5', vocabulary_score: '5', grammar_score: '6.5', understanding_score: '9',
  speaking_note: 'Tampered description', cefr_score: 'B1', before: 'Before', after: 'After',
  period_label: 'October 2026', grade: 'B', tutor_name: 'Tutor', ...extra,
});
const send = async (user, url, data) => {
  const res = await fetch(base + url, {
    method: data ? 'POST' : 'GET', redirect: 'manual',
    headers: { 'X-Test-User': String(user), Origin: base }, body: data ? new URLSearchParams(data) : undefined,
  });
  return { status: res.status, location: res.headers.get('location'), flash: decodeURIComponent(res.headers.get('x-test-flash') || ''), html: await res.text() };
};
const latest = async () => (await db.query('SELECT * FROM certificates ORDER BY id DESC LIMIT 1')).rows[0];
const count = async () => Number((await db.query('SELECT count(*) FROM certificates')).rows[0].count);

test('tutor creates a report; stored JSON and member/print pages show exact rubric text', async () => {
  const res = await send(1, '/tutor/certificate', body());
  assert.equal(res.status, 302); assert.match(res.flash, /^success:/);
  const cert = await latest();
  assert.equal(cert.details.assessment_version, 'speaking-1-9-v1');
  assert.equal(cert.details.assessments.speaking.level, 'Elementary');
  assert.equal(cert.details.notes.speaking, 'Can speak in simple sentences about familiar topics');
  assert.equal(cert.details.assessments.understanding.level, 'Proficient');
  assert.ok(synced.includes(cert.id));
  for (const url of ['/member/certificate', `/member/certificate/${cert.id}/print?preview=1`, `/tutor/certificate/${cert.id}/print`, '/tutor/certificate', '/admin/certificate']) {
    const user = url.startsWith('/member') ? 2 : url.startsWith('/admin') ? 4 : 1;
    const page = await send(user, url);
    assert.equal(page.status, 200);
    assert.ok(page.html.includes('Can speak in simple sentences about familiar topics'), url);
    assert.ok(!page.html.includes('Tampered description'));
  }
});

test('tutor updates and admin updates recompute saved assessments', async () => {
  const cert = await latest();
  for (const [user, role, score, expected] of [[1, 'tutor', '8.5', 'Proficient'], [4, 'admin', '5.5', 'Upper Intermediate']]) {
    const res = await send(user, `/${role}/certificate/${cert.id}/update`, body({ speaking_score: score }));
    assert.match(res.flash, /^success:/);
    const saved = await latest();
    assert.equal(saved.details.scores.speaking_score, score);
    assert.equal(saved.details.assessments.speaking.level, expected);
    const page = await send(2, `/member/certificate/${cert.id}/print?preview=1`);
    assert.ok(page.html.includes(expected));
    assert.ok(page.html.includes(`${score} / 9`));
  }
});

test('invalid create/update requests cannot persist, even without browser validation', async () => {
  const cert = await latest();
  const before = JSON.stringify(cert.details);
  const size = await count();
  for (const [user, role] of [[1, 'tutor'], [4, 'admin']]) {
    for (const invalid of ['', '0', '10', '3.7', 'NaN', 'Infinity']) {
      for (const suffix of ['', `/${cert.id}/update`]) {
        const res = await send(user, `/${role}/certificate${suffix}`, body({ speaking_score: invalid }));
        assert.match(res.flash, /^error:/, `${role} ${invalid}`);
      }
    }
    const res = await send(user, `/${role}/certificate`, body({ before: '', after: '' }));
    assert.match(res.flash, /^error:/);
  }
  assert.equal(await count(), size);
  assert.equal(JSON.stringify((await latest()).details), before);
});

test('tutor cannot issue for another member/program or update/read someone else’s report', async () => {
  const size = await count();
  const cert = await latest();
  for (const data of [body({ member_id: '5' }), body({ program_id: '2' })]) {
    assert.match((await send(1, '/tutor/certificate', data)).flash, /^error:/);
  }
  assert.match((await send(3, '/tutor/certificate', body())).flash, /^error:/);
  assert.match((await send(3, `/tutor/certificate/${cert.id}/update`, body())).flash, /^error:/);
  assert.equal((await send(3, `/tutor/certificate/${cert.id}/print`)).status, 302);
  assert.equal((await send(5, `/member/certificate/${cert.id}/print`)).status, 302);
  assert.equal((await send(0, '/tutor/certificate', body())).location, '/login');
  assert.equal((await send(2, '/tutor/certificate', body())).status, 403);
  assert.equal(await count(), size);
});

test('admin can create Holiday reports outside tutor schedules', async () => {
  const res = await send(4, '/admin/certificate', body({ member_id: '5', program_id: '2', category: 'Holiday Class' }));
  assert.match(res.flash, /^success:/);
  const cert = await latest();
  assert.equal(cert.member_id, 5);
  assert.equal(cert.details.assessments.speaking.level, 'Elementary');
  assert.ok((await send(5, `/member/certificate/${cert.id}/print?preview=1`)).html.includes('A2 · Elementary'));
});
