// End to end: the integration API and the Meta split per program (spec 0002), driven through the real app the way
// members and the admin use it, against a throwaway database. covers: AC-1 to AC-8
//
// Opt in: `npm run test:e2e` (or TEST_DB=1). It needs the local PostgreSQL from .env, with a user allowed to
// CREATE DATABASE. Nothing leaves this machine: see test/helpers/testApp.js and fakeOutbound.js.
// The steps run in order and share one database: each step starts from the state the previous step left.
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  ROOT, TOKEN, ADMIN, createDatabase, startApp, createKey, apiClientCli, Visitor, api, walk, waitFor,
} = require('../helpers/testApp');
const { runPixelScript } = require('../helpers/pixel');

const RUN = process.env.TEST_DB === '1' || process.env.npm_lifecycle_event === 'test:e2e';
const PIXEL = { adult: '437257375443216', kids: '795811645813656' };
const LAG_MS = 6000; // the API holds back changes younger than 5 seconds
const PROOF = path.join(ROOT, 'public', 'img', 'contoh-bukti-pembayaran.jpeg');
const UPLOADS = path.join(ROOT, 'public', 'uploads');
const stamp = Date.now().toString(36);
const sha = (v) => crypto.createHash('sha256').update(String(v).trim().toLowerCase()).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const byNumber = (a, b) => a - b;

const formulir = (program, label) => ({
  name: `Uji ${label}`, email: `uji-${label.toLowerCase()}-${stamp}@demo.test`, phone: '081200001234', city: 'Bandung',
  education_level: 'S1', occupation: 'Karyawan', age: program === 'kids' ? '10' : '28', phone_last_three: '123',
  program_type: program, selected_class: program === 'kids' ? 'SMART KIDS' : 'SPEAK UP 1', package_group: 'VIP',
  package_name: 'VIP', package_price: '980000', duration: '2 MINGGU', meeting_count: '10',
  study_time: '19.00 WIB - 20.00 WIB', start_date: '2 November 2026',
});

const denganBukti = (fields) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('transfer_proof', new Blob([fs.readFileSync(PROOF)], { type: 'image/jpeg' }), 'bukti.jpg');
  return form;
};

const trackSingles = (html) => runPixelScript(html).calls.filter((c) => c[0] === 'trackSingle');
const serverEvents = (app, name) => app.outbound().filter((o) => o.body && o.body.data && o.body.data[0].event_name === name);

describe('integration API and Meta split, end to end', { skip: RUN ? false : 'needs local PostgreSQL: run npm run test:e2e' }, () => {
  let db;
  let app;
  let mainKey;
  let call;
  let admin;
  let uploadsBefore;
  const people = {};
  const cursors = {};

  before(async () => {
    uploadsBefore = new Set(fs.existsSync(UPLOADS) ? fs.readdirSync(UPLOADS) : []);
    db = await createDatabase();
    app = await startApp({ db, meta: true });
    mainKey = (await createKey(db, 'Uji E2E')).key;
    call = api(app.url, mainKey);

    // A member with two registrations and one renewal, plus a few others, written straight into the database.
    const programId = (await db.query("SELECT id FROM programs WHERE name = 'SPEAK UP 1'")).rows[0].id;
    const user = async (label) => (await db.query(
      "INSERT INTO users (name, email, password, role, is_active) VALUES ($1, $2, 'x', 'member', true) RETURNING id",
      [`Uji ${label}`, `uji-${label}-${stamp}@demo.test`],
    )).rows[0].id;
    const reg = async (userId, code, program, status, daysAgo) => (await db.query(`
      INSERT INTO member_registrations (registration_code, user_id, name, email, program_type, selected_class, package_name,
        package_price, phone_last_three, status, created_at, confirmed_at)
      VALUES ($1, $2, 'Uji', 'uji@demo.test', $3, 'SPEAK UP 1', 'VIP', 980000, '045', $4::text,
        NOW() - make_interval(days => $5::int), CASE WHEN $4::text = 'confirmed' THEN NOW() - make_interval(days => $5::int) END)
      RETURNING id`, [`REG-UJI-${code}-${stamp}`.toUpperCase(), userId, program, status, daysAgo])).rows[0].id;
    const dua = await user('dua');
    people.twice = { userId: dua, older: await reg(dua, 'LAMA', 'adult', 'confirmed', 40), newer: await reg(dua, 'BARU', 'adult', 'confirmed', 10) };
    await db.query(`INSERT INTO renewal_requests (member_id, program_id, package_name, package_price, status, created_at, updated_at)
      VALUES ($1, $2, 'VIP', 880000, 'pending', NOW() - interval '5 days', NOW() - interval '5 days')`, [dua, programId]);
    // A member an admin created without the registration form, with an approved renewal.
    const tanpa = await user('tanpa-formulir');
    people.noForm = { userId: tanpa, email: `uji-tanpa-formulir-${stamp}@demo.test` };
    people.noForm.renewalId = (await db.query(`INSERT INTO renewal_requests
      (member_id, program_id, package_name, package_price, status, processed_at, created_at, updated_at)
      VALUES ($1, $2, 'VIP', 880000, 'approved', NOW() - interval '3 days', NOW() - interval '4 days', NOW() - interval '3 days')
      RETURNING id`, [tanpa, programId])).rows[0].id;
    for (let n = 0; n < 6; n += 1) await reg(await user(`lain${n}`), `LAIN${n}`, n % 2 ? 'kids' : 'adult', n % 3 ? 'confirmed' : 'pending_payment', 20 - n);
  });

  after(async () => {
    if (app) await app.stop();
    if (db) await db.drop();
    // Proof images this run uploaded: new files in public/uploads that are byte for byte the sample proof.
    if (uploadsBefore && fs.existsSync(UPLOADS)) {
      const sample = fs.readFileSync(PROOF);
      for (const name of fs.readdirSync(UPLOADS)) {
        const file = path.join(UPLOADS, name);
        if (!uploadsBefore.has(name) && fs.readFileSync(file).equals(sample)) fs.rmSync(file);
      }
    }
  });

  test('AC-7 registering sends CompleteRegistration to the program pixel only, from the browser and the server', async () => {
    for (const [label, program] of [['A', 'adult'], ['B', 'kids'], ['C', 'adult'], ['D', 'kids']]) {
      const visitor = new Visitor(app.url);
      const form = await visitor.get('/register');
      assert.equal(form.status, 200);
      assert.deepEqual(runPixelScript(form.html).calls, [['init', PIXEL.adult], ['init', PIXEL.kids], ['track', 'PageView']]);

      const sent = await visitor.post('/register', formulir(program, label));
      const m = /^\/pendaftaran\/(REG-[A-Z0-9-]+)$/.exec(sent.location || '');
      assert.ok(sent.status === 302 && m, `${label}: ${sent.status} ${sent.location}`);
      const thanks = (await visitor.get(sent.location)).html;
      assert.match(thanks, /Rp\s980\.123<\/strong>/, `${label}: the page asks for price + unique code, like the email`);
      const singles = trackSingles(thanks);
      assert.equal(singles.length, 1, label);
      assert.deepEqual(singles[0].slice(1, 4), [PIXEL[program], 'CompleteRegistration', { value: 980000, currency: 'IDR', content_name: 'VIP' }]);

      const row = (await db.query('SELECT id, user_id FROM member_registrations WHERE registration_code = $1', [m[1]])).rows[0];
      people[label] = { program, code: m[1], regId: row.id, userId: row.user_id, visitor, eventId: singles[0][4].eventID };
    }

    const events = await waitFor(() => { const e = serverEvents(app, 'CompleteRegistration'); return e.length >= 4 && e; }, 10000, 'CompleteRegistration dari server');
    for (const label of ['A', 'B', 'C', 'D']) {
      const p = people[label];
      const ev = events.find((o) => o.body.data[0].event_id === p.eventId);
      assert.ok(ev, `${label}: the server event shares the browser event id, so Meta counts it once`);
      assert.equal(ev.path, `/v19.0/${PIXEL[p.program]}/events`, label);
      assert.equal(ev.query.access_token, TOKEN[p.program], label);
      assert.equal(ev.body.test_event_code, undefined, label);
      assert.deepEqual(ev.body.data[0].user_data.external_id, [sha(p.code)], label);
    }
    assert.deepEqual(app.outbound().filter((o) => o.host !== 'graph.facebook.com'), []);
  });

  test('AC-7 confirming a transfer sends Purchase to the program pixel only', async () => {
    for (const label of ['C', 'D']) {
      const p = people[label];
      const sent = await p.visitor.post(`/konfirmasi-transfer/${p.code}`, denganBukti({ password: 'UjiMember#2026' }));
      assert.equal(sent.status, 302, label);
      assert.equal(sent.location, '/member', label);
      p.confirmedAt = Date.now();
      const home = await p.visitor.get('/member');
      assert.equal(home.status, 200, label);
      const singles = trackSingles(home.html);
      assert.deepEqual(singles.map((c) => c.slice(1, 3)), [[PIXEL[p.program], 'Purchase']], label);
      p.purchaseId = singles[0][4].eventID;
    }
    const events = await waitFor(() => { const e = serverEvents(app, 'Purchase'); return e.length >= 2 && e; }, 10000, 'Purchase dari server');
    for (const label of ['C', 'D']) {
      const p = people[label];
      const ev = events.find((o) => o.body.data[0].event_id === p.purchaseId);
      assert.ok(ev, label);
      assert.equal(ev.path, `/v19.0/${PIXEL[p.program]}/events`, label);
      assert.equal(ev.query.access_token, TOKEN[p.program], label);
      assert.equal(ev.body.data[0].custom_data.value, 980000, label);
    }
  });

  test('AC-2 copying /registrations page by page returns every registration once, with every column and its payments', async () => {
    await sleep(LAG_MS);
    const ids = (await db.query('SELECT id FROM member_registrations ORDER BY id')).rows.map((r) => r.id);
    const columns = (await db.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'member_registrations'",
    )).rows.map((r) => camel(r.column_name));
    const { rows, cursor } = await walk(call, 'registrations');
    cursors.reg = cursor;

    assert.deepEqual(rows.map((r) => r.id).sort(byNumber), ids);
    for (const r of rows) {
      assert.deepEqual(Object.keys(r).sort(), [...columns, 'changedAt', 'payments'].sort(), `row ${r.id}`);
      assert.equal(r.payments[0].paymentId, `registration:${r.id}`);
    }
    const ordered = rows.every((r, i) => i === 0 || rows[i - 1].changedAt < r.changedAt || (rows[i - 1].changedAt === r.changedAt && rows[i - 1].id < r.id));
    assert.ok(ordered, 'rows come in (changedAt, id) order');

    const c = rows.find((r) => r.id === people.C.regId);
    assert.equal(c.status, 'confirmed');
    assert.equal(c.programType, 'adult');
    assert.equal(c.payments[0].amount, 980123);
    assert.equal(c.payments[0].transferProofUrl, `${app.url}${c.transferProof}`);
    assert.ok(Math.abs(Date.parse(c.payments[0].approvedAt) - people.C.confirmedAt) < 60000, 'approvedAt is the real moment in UTC');

    const older = rows.find((r) => r.id === people.twice.older);
    const newer = rows.find((r) => r.id === people.twice.newer);
    assert.equal(older.payments.length, 1, 'renewals are not repeated on an older registration');
    assert.deepEqual(newer.payments.map((p) => [p.kind, p.status]), [['registration', 'confirmed'], ['renewal', 'pending']]);
  });

  test('AC-4 /approved-transfers lists every confirmed registration and approved renewal in order of approval', async () => {
    const expected = Number((await db.query(`
      SELECT (SELECT count(*) FROM member_registrations WHERE status = 'confirmed' AND confirmed_at IS NOT NULL)
           + (SELECT count(*) FROM renewal_requests WHERE status = 'approved' AND processed_at IS NOT NULL) AS n`)).rows[0].n);
    const { rows, cursor } = await walk(call, 'approved-transfers');
    cursors.transfers = cursor;
    assert.equal(rows.length, expected);
    assert.ok(rows.every((t, i) => i === 0 || rows[i - 1].approvedAt <= t.approvedAt));
    for (const label of ['C', 'D']) {
      const t = rows.find((x) => x.paymentId === `registration:${people[label].regId}`);
      assert.ok(t, label);
      assert.equal(t.registration.registrationCode, people[label].code);
      assert.equal(t.member.id, people[label].userId);
      assert.equal(t.amount, 980123);
    }
    const noForm = rows.find((t) => t.paymentId === `renewal:${people.noForm.renewalId}`);
    assert.ok(noForm, 'a renewal of a member without a registration is listed');
    assert.equal(noForm.registration, null);
    assert.deepEqual(
      { id: noForm.member.id, email: noForm.member.email, programName: noForm.programName, amount: noForm.amount },
      { id: people.noForm.userId, email: people.noForm.email, programName: 'SPEAK UP 1', amount: 880000 },
      'it still names who paid and for which program',
    );
    const deleted = await walk(call, 'deleted-registrations');
    assert.deepEqual(deleted.rows, []);
    cursors.deleted = deleted.cursor;
  });

  test('AC-3 AC-5 a transfer proof, an admin edit, and a renewal re-emit only their registrations; a deletion is announced', async () => {
    const { A: a, B: b, C: c, D: d } = people;
    const sent = await a.visitor.post(`/konfirmasi-transfer/${a.code}`, denganBukti({ password: 'UjiMember#2026' }));
    assert.equal(sent.status, 302);
    assert.deepEqual((await call(`/registrations?cursor=${cursors.reg}`)).body.data, [], 'a change younger than 5 seconds is held back');

    admin = new Visitor(app.url);
    assert.equal((await admin.post('/login', ADMIN)).status, 302);
    const current = (await db.query(`
      SELECT city, education_background, education_level, occupation, age::text, instagram, friend_name, program_type,
             selected_class, package_group, package_name, package_price::text, duration, meeting_count, study_time,
             start_date, preferred_tutor, phone_last_three, coupon_code, referral_code
        FROM member_registrations WHERE id = $1`, [b.regId])).rows[0];
    const form = Object.fromEntries(Object.entries(current).map(([k, v]) => [k, v === null ? '' : v]));
    const edit = await admin.post(`/admin/users/${b.userId}/registration`, { ...form, registration_id: String(b.regId), city: 'Cimahi' });
    assert.equal(edit.location, `/admin/users/${b.userId}`);

    const programId = (await db.query("SELECT id FROM programs WHERE name = 'SPEAK UP 1'")).rows[0].id;
    const renewal = await c.visitor.post('/member/renewal', denganBukti({
      program_id: String(programId), preferred_start_date: '2026-11-16', study_time: '19.00 WIB - 20.00 WIB', phone: '081200001234',
      selected_class: 'SPEAK UP 1', package_name: 'VIP', package_price: '980000', notes: 'uji perpanjangan',
    }));
    assert.equal(renewal.status, 302);
    c.renewalId = (await db.query('SELECT id FROM renewal_requests WHERE member_id = $1', [c.userId])).rows[0].id;

    const removed = await admin.post(`/admin/users/${d.userId}/delete`, {});
    assert.equal(removed.location, '/admin/users');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM member_registrations WHERE id = $1', [d.regId])).rows[0].n, 0);

    await sleep(LAG_MS);
    const regs = await walk(call, 'registrations', cursors.reg);
    cursors.reg = regs.cursor;
    assert.deepEqual(regs.rows.map((r) => r.id).sort(byNumber), [a.regId, b.regId, c.regId].sort(byNumber));
    const byId = new Map(regs.rows.map((r) => [r.id, r]));
    assert.equal(byId.get(a.regId).status, 'confirmed');
    assert.ok(byId.get(a.regId).payments[0].approvedAt);
    assert.equal(byId.get(b.regId).city, 'Cimahi');
    const renewalPayment = byId.get(c.regId).payments[1];
    assert.deepEqual(
      { id: renewalPayment.paymentId, kind: renewalPayment.kind, status: renewalPayment.status, amount: renewalPayment.amount, approvedAt: renewalPayment.approvedAt },
      { id: `renewal:${c.renewalId}`, kind: 'renewal', status: 'pending', amount: 880000, approvedAt: null },
    );

    const transfers = await walk(call, 'approved-transfers', cursors.transfers);
    cursors.transfers = transfers.cursor;
    assert.deepEqual(transfers.rows.map((t) => t.paymentId), [`registration:${a.regId}`]);

    const deleted = await walk(call, 'deleted-registrations', cursors.deleted);
    cursors.deleted = deleted.cursor;
    assert.deepEqual(deleted.rows.map(({ id, registrationCode }) => ({ id, registrationCode })), [{ id: d.regId, registrationCode: d.code }]);
    assert.ok(!(await walk(call, 'registrations')).rows.some((r) => r.id === d.regId), 'gone from /registrations');
    assert.ok(!(await walk(call, 'approved-transfers')).rows.some((t) => t.registrationDbId === d.regId), 'gone from /approved-transfers');
  });

  test('AC-3 AC-4 approving a renewal re-emits its registration and lists it as an approved transfer; a no-op update does not', async () => {
    const c = people.C;
    await db.query('UPDATE member_registrations SET city = city WHERE id = $1', [people.twice.older]);
    const approved = await admin.post(`/admin/enrollments/renewal-requests/${c.renewalId}`, {
      action: 'approve', admin_notes: 'uji', start_date: '2026-11-16', end_date: '2026-12-16',
    });
    assert.equal(approved.location, '/admin/enrollments');

    await sleep(LAG_MS);
    const regs = await walk(call, 'registrations', cursors.reg);
    assert.deepEqual(regs.rows.map((r) => r.id), [c.regId]);
    assert.equal(regs.rows[0].payments[1].status, 'approved');
    assert.ok(regs.rows[0].payments[1].approvedAt);

    const transfers = await walk(call, 'approved-transfers', cursors.transfers);
    assert.equal(transfers.rows.length, 1);
    const [t] = transfers.rows;
    assert.deepEqual(
      { paymentId: t.paymentId, kind: t.kind, memberId: t.memberId, registrationDbId: t.registrationDbId, amount: t.amount, registrationId: t.registration.id },
      { paymentId: `renewal:${c.renewalId}`, kind: 'renewal', memberId: c.userId, registrationDbId: c.regId, amount: 880000, registrationId: c.regId },
    );
    assert.ok(t.transferProofUrl.startsWith(`${app.url}/uploads/`));
  });

  test('AC-1 a revoked key is refused from its next request', async () => {
    const { id, key } = await createKey(db, 'Uji Cabut');
    const own = api(app.url, key);
    assert.equal((await own('/ping')).status, 200);
    await apiClientCli(db, ['cabut', String(id)]);
    const res = await own('/ping');
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'unauthorized');
  });

  test('AC-6 a key with an IP list refuses other callers until their IP is added', async () => {
    const { id, key } = await createKey(db, 'Uji IP', ['--ips=203.0.113.50']);
    const own = api(app.url, key);
    const refused = await own('/ping');
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, 'forbidden_ip');
    await apiClientCli(db, ['ips', String(id), '127.0.0.1,::1']);
    assert.equal((await own('/ping')).status, 200);
  });

  test('API answers never start a session and are never cached', async () => {
    const res = await fetch(`${app.url}/api/integrasi/v1/registrations?limit=1`, { headers: { Authorization: `Bearer ${mainKey}` } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.headers.getSetCookie(), []);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  test('the access log keeps endpoint, status, and row count of each answered call', async () => {
    const { id, key } = await createKey(db, 'Uji Log');
    const own = api(app.url, key);
    await own('/registrations?limit=2');
    await own('/registrations?limit=0');
    const read = async () => (await db.query('SELECT endpoint, status, row_count FROM api_access_log WHERE client_id = $1 ORDER BY id', [id])).rows;
    let rows = await read();
    for (let n = 0; n < 20 && rows.length < 2; n += 1) { await sleep(100); rows = await read(); }
    assert.deepEqual(rows, [
      { endpoint: 'registrations', status: 200, row_count: 2 },
      { endpoint: 'registrations', status: 400, row_count: 0 },
    ]);
  });

  test('AC-6 the 121st request of a key within a minute gets 429 with Retry-After', async () => {
    const own = api(app.url, (await createKey(db, 'Uji Laju')).key);
    const statuses = [];
    let last;
    for (let n = 0; n < 121; n += 1) { last = await own('/ping'); statuses.push(last.status); }
    assert.deepEqual([...new Set(statuses.slice(0, 120))], [200]);
    assert.equal(last.status, 429);
    assert.ok(Number(last.headers.get('retry-after')) >= 1);
  });

  test('AC-8 with META_CAPI_ENABLED unset nothing goes to Meta, from the browser or the server', async () => {
    const off = await startApp({ db, meta: false });
    try {
      assert.match(off.output(), /kiriman=mati/);
      const visitor = new Visitor(off.url);
      const form = await visitor.get('/register');
      assert.ok(!form.html.includes('fbq(') && !form.html.includes('connect.facebook.net'));
      const sent = await visitor.post('/register', formulir('kids', 'E'));
      assert.equal(sent.status, 302);
      assert.ok(!(await visitor.get(sent.location)).html.includes('fbq('));
      await sleep(1500);
      assert.deepEqual(off.outbound(), []);
    } finally {
      await off.stop();
    }
  });

  // Runs last: it locks this machine's IP out of the API for a minute.
  test('AC-6 a burst of wrong keys from one IP locks that IP out, valid keys included', async () => {
    const wrong = api(app.url, `kelas_${'A'.repeat(43)}`);
    let unauthorized = 0;
    let res = await wrong('/ping');
    while (res.status === 401 && unauthorized < 31) { unauthorized += 1; res = await wrong('/ping'); }
    assert.equal(res.status, 429);
    assert.ok(unauthorized >= 1 && unauthorized <= 30, `${unauthorized} answers of 401 before the lock`);
    const valid = await call('/ping');
    assert.equal(valid.status, 429);
    assert.ok(Number(valid.headers.get('retry-after')) >= 1);
  });
});
