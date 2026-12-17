// Real HTTP, multer, auth, EJS, disk files and PostgreSQL (PGlite).
// Only session identity is supplied by the fixture; roles/access come from SQL.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const express = require('express');
const { PGlite } = require('@electric-sql/pglite');

let db, server, base, directory, cert;
let rejectInsert = false;
const databasePath = require.resolve('../../src/config/database');
require.cache[databasePath] = { id: databasePath, filename: databasePath, loaded: true, exports: {
  query: (sql, params) => {
    if (rejectInsert && sql.startsWith('INSERT INTO luxury_certificates')) throw new Error('Simulated database failure');
    return db.query(sql, params);
  }, pool: { end: async () => {} },
} };
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
const count = async () => Number((await db.query('SELECT count(*) FROM luxury_certificates')).rows[0].count);
const send = (user, url, body, extra = {}) => fetch(base + url, {
  method: body ? 'POST' : 'GET', redirect: 'manual',
  headers: { 'X-Test-User': String(user), Origin: base, ...extra }, body,
});
const form = (extra = {}, bytes = pdf, filename = 'certificate.pdf') => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ member_id: '2', title: 'Luxury Speaking Oktober', ...extra })) data.append(key, value);
  if (bytes !== null) data.append('certificate', new Blob([bytes]), filename);
  return data;
};
const flash = res => decodeURIComponent(res.headers.get('x-test-flash') || '');
const download = id => `/member/luxury-certificates/${id}/download`;

before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'luxury-certificates-test-'));
  process.env.LUXURY_CERTIFICATE_DIR = directory;
  db = new PGlite();
  const schema = await fs.readFile('migrations/init.sql', 'utf8');
  await db.exec(schema.match(/CREATE TABLE IF NOT EXISTS users \([\s\S]*?\n\);/)[0]);
  await db.exec(`INSERT INTO users (id, name, email, password, role, is_luxury) VALUES
    (1, 'Admin', 'admin@example.test', 'x', 'admin', false),
    (2, 'Luxury One', 'one@example.test', 'x', 'member', true),
    (3, 'Luxury Two', 'two@example.test', 'x', 'member', true),
    (4, 'Regular Member', 'regular@example.test', 'x', 'member', false),
    (5, 'Tutor', 'tutor@example.test', 'x', 'tutor', true)`);
  const app = express();
  app.set('views', path.resolve('src/views'));
  app.set('view engine', 'ejs');
  app.use(express.static(path.resolve('public')));
  app.use(express.urlencoded({ extended: true }));
  app.use((req, res, next) => {
    const id = Number(req.headers['x-test-user']);
    req.session = { user: id ? { id, role: 'member', is_luxury: true } : null };
    req.flash = (type, message) => { if (message) res.set('X-Test-Flash', encodeURIComponent(type + ':' + message)); return []; };
    res.locals.formatDate = () => '22 Oktober 2026';
    next();
  });
  app.use(require('../../src/middleware/security').sameOrigin);
  app.use('/admin', require('../../src/routes/admin'));
  app.use('/member', require('../../src/routes/member'));
  app.use((err, req, res, next) => res.status(500).send('Request failed'));
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) await db.close();
  if (directory) await fs.rm(directory, { recursive: true, force: true });
  delete process.env.LUXURY_CERTIFICATE_DIR;
});

test('admin sees only active Luxury member recipients and can upload a private certificate', async () => {
  const page = await send(1, '/admin/luxury-certificates');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Luxury One/);
  assert.doesNotMatch(html, /Regular Member|tutor@example.test/);
  const created = await send(1, '/admin/luxury-certificates', form());
  assert.equal(created.status, 302); assert.match(flash(created), /^success:/);
  cert = (await db.query('SELECT * FROM luxury_certificates')).rows[0];
  assert.equal(cert.member_id, 2); assert.equal(cert.uploaded_by, 1);
  assert.equal(cert.mime_type, 'application/pdf');
  assert.deepEqual(await fs.readFile(path.join(directory, cert.stored_name)), pdf);
  assert.equal((await fs.stat(path.join(directory, cert.stored_name))).mode & 0o777, 0o600);
});

test('owner lists and downloads exact bytes; admin can download; no public path exposes file', async () => {
  const page = await send(2, '/member/luxury-certificates');
  assert.equal(page.status, 200); assert.match(await page.text(), /Luxury Speaking Oktober/);
  for (const [user, url] of [[2, download(cert.id)], [1, `/admin/luxury-certificates/${cert.id}/download`]]) {
    const response = await send(user, url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition'), /^attachment;/);
    assert.match(response.headers.get('content-type'), /application\/pdf/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf);
  }
  for (const prefix of ['/uploads/', '/storage/luxury-certificates/']) {
    assert.equal((await send(0, prefix + cert.stored_name)).status, 404);
  }
});

test('ownership, role, login and Luxury membership are checked on direct URLs', async () => {
  const other = await send(3, '/member/luxury-certificates');
  assert.doesNotMatch(await other.text(), /Luxury Speaking Oktober/);
  assert.equal((await send(3, download(cert.id))).status, 404);
  const regular = await send(4, download(cert.id));
  assert.equal(regular.status, 302); assert.equal(regular.headers.get('location'), '/member');
  assert.equal((await send(5, download(cert.id))).status, 403);
  assert.equal((await send(0, download(cert.id))).headers.get('location'), '/login');
  for (const user of [2, 4, 5]) {
    assert.equal((await send(user, '/admin/luxury-certificates', form())).status, 403);
    assert.equal((await send(user, `/admin/luxury-certificates/${cert.id}/download`)).status, 403);
    assert.equal((await send(user, `/admin/luxury-certificates/${cert.id}/status`, new URLSearchParams({ is_active: 'false' }))).status, 403);
  }
  assert.equal(await count(), 1);
});

test('revoking and restoring certificate access works; database access changes take effect immediately', async () => {
  const statusUrl = `/admin/luxury-certificates/${cert.id}/status`;
  assert.match(flash(await send(1, statusUrl, new URLSearchParams({ is_active: 'false' }))), /^success:/);
  assert.equal((await send(2, download(cert.id))).status, 404);
  assert.doesNotMatch(await (await send(2, '/member/luxury-certificates')).text(), /Luxury Speaking Oktober/);
  assert.match(flash(await send(1, statusUrl, new URLSearchParams({ is_active: 'true' }))), /^success:/);
  assert.equal((await send(2, download(cert.id))).status, 200);
  await db.exec('UPDATE users SET is_luxury = false WHERE id = 2');
  assert.equal((await send(2, download(cert.id))).headers.get('location'), '/member');
  assert.match(flash(await send(1, statusUrl, new URLSearchParams({ is_active: 'true' }))), /^error:/);
  await db.exec('UPDATE users SET is_luxury = true, is_active = false WHERE id = 2');
  assert.equal((await send(2, download(cert.id))).headers.get('location'), '/login');
  await db.exec('UPDATE users SET is_active = true WHERE id = 2');
});

test('invalid upload inputs cannot create records or orphaned files', async () => {
  const beforeCount = await count();
  const beforeFiles = await fs.readdir(directory);
  const invalid = [
    form({ member_id: '4' }), form({ member_id: '5' }), form({ member_id: '999999999999' }),
    form({ title: ' ' }), form({ title: 'a'.repeat(181) }), form({}, null),
    form({}, Buffer.from('<script>alert(1)</script>'), 'fake.pdf'),
    form({}, pdf, 'fake.png'), form({}, pdf, 'certificate.html'),
    form({}, Buffer.alloc(10 * 1024 * 1024 + 1, 65)),
  ];
  for (const data of invalid) {
    const response = await send(1, '/admin/luxury-certificates', data);
    assert.equal(response.status, 302); assert.match(flash(response), /^error:/);
  }
  assert.equal(await count(), beforeCount);
  assert.deepEqual(await fs.readdir(directory), beforeFiles);
});

test('failed database insertion cleans up the file; cross-site uploads are rejected', async () => {
  const beforeFiles = await fs.readdir(directory);
  rejectInsert = true;
  try { assert.equal((await send(1, '/admin/luxury-certificates', form())).status, 500); }
  finally { rejectInsert = false; }
  assert.deepEqual(await fs.readdir(directory), beforeFiles);
  assert.equal((await send(1, '/admin/luxury-certificates', form(), { Origin: 'https://other.example' })).status, 403);
});

test('PNG and JPEG uploads retain their type and HTML in titles is escaped', async () => {
  const fixtures = [
    ['png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=', 'base64'), 'image/png'],
    ['jpeg', Buffer.from([255, 216, 255, 224, 0, 2, 255, 217]), 'image/jpeg'],
  ];
  for (const [ext, bytes, mime] of fixtures) {
    assert.match(flash(await send(1, '/admin/luxury-certificates', form({ title: '<script>bad</script>' }, bytes, `certificate.${ext}`))), /^success:/);
    const latest = (await db.query('SELECT id FROM luxury_certificates ORDER BY id DESC LIMIT 1')).rows[0];
    const response = await send(2, download(latest.id));
    assert.equal(response.headers.get('content-type'), mime);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  const html = await (await send(2, '/member/luxury-certificates')).text();
  assert.doesNotMatch(html, /<script>bad<\/script>/);
  assert.match(html, /&lt;script&gt;bad/);
  const searched = await (await send(1, '/admin/luxury-certificates?search=Luxury%20Speaking')).text();
  assert.match(searched, /Luxury Speaking Oktober/); assert.doesNotMatch(searched, /&lt;script&gt;bad/);
});

test('malformed IDs, missing files and tampered storage paths fail safely', async () => {
  for (const id of ['abc', '2147483648', '999999', '-1']) assert.equal((await send(2, download(id))).status, 404);
  await db.query('UPDATE luxury_certificates SET stored_name = $1 WHERE id = $2', ['../../.env', cert.id]);
  assert.equal((await send(2, download(cert.id))).status, 404);
  await db.query('UPDATE luxury_certificates SET stored_name = $1 WHERE id = $2', [cert.stored_name, cert.id]);
  await fs.unlink(path.join(directory, cert.stored_name));
  const missing = await send(2, download(cert.id));
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-type'), /text\/html/);
  assert.equal(missing.headers.get('content-disposition'), null);
});
