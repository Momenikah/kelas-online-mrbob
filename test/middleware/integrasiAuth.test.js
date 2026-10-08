// The gate in front of /api/integrasi/v1 (spec 0002): key check, IP list, rate limits, and the access log.
// The database is faked at its boundary (test/helpers/fakeDatabase.js). The middleware is called directly, so each test
// can choose the caller IP. Limiters live for the whole process, so every test uses its own IPs and clients.
// covers: AC-1 (401), AC-6 (403, 429 with Retry-After)
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const db = require('../helpers/fakeDatabase');
const { integrasiAuth } = require('../../src/middleware/integrasiAuth');
const { buatKunci } = require('../../src/utils/integrasiKunci');

const tick = () => new Promise((resolve) => setImmediate(resolve));

const fakeRes = () => {
  const res = new EventEmitter();
  Object.assign(res, { statusCode: 200, headers: {}, locals: {}, body: undefined });
  res.set = (k, v) => { res.headers[k.toLowerCase()] = v; return res; };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; setImmediate(() => res.emit('finish')); return res; };
  return res;
};

// One request through the middleware. When it lets the request through, the route answers 200 like the real one.
const panggil = async ({ ip = '198.51.100.1', path = '/ping', key, header = 'authorization' } = {}) => {
  const headers = {};
  if (key && header === 'authorization') headers.authorization = `Bearer ${key}`;
  if (key && header === 'x-api-key') headers['x-api-key'] = key;
  const req = { ip, path, headers, query: {} };
  const res = fakeRes();
  let lolos = false;
  await integrasiAuth(req, res, () => { lolos = true; });
  if (lolos) { res.locals.rowCount = 2; res.json({ ok: true }); }
  await tick();
  await tick();
  return { req, res, lolos };
};

const logUntuk = (ip) => db.state.log.filter((row) => row.ip === ip);

describe('integrasiAuth', () => {
  test('AC-1 answers 401 without a key and marks the answer as not cacheable', async () => {
    const { res, lolos } = await panggil({ ip: '198.51.100.10' });
    assert.equal(lolos, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.error.code, 'unauthorized');
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  test('AC-1 answers 401 for a well formed key that is not on file', async () => {
    const { res } = await panggil({ ip: '198.51.100.11', key: buatKunci() });
    assert.equal(res.statusCode, 401);
  });

  test('AC-1 lets a valid key through, from either header, and names the client', async () => {
    const key = db.addClient({ id: 101, name: 'KPI Ads' });
    for (const header of ['authorization', 'x-api-key']) {
      const { req, lolos, res } = await panggil({ ip: '198.51.100.12', key, header });
      assert.equal(lolos, true, header);
      assert.deepEqual(req.apiClient, { id: 101, name: 'KPI Ads' });
      assert.equal(res.headers['cache-control'], 'no-store');
    }
  });

  test('answers 500, not 401, when the key cannot be checked because the database fails', async (t) => {
    t.mock.method(console, 'error', () => {});
    db.state.failKeyLookup = true;
    try {
      const { res } = await panggil({ ip: '198.51.100.13', key: buatKunci() });
      assert.equal(res.statusCode, 500);
      assert.equal(res.body.error.code, 'server_error');
    } finally {
      db.state.failKeyLookup = false;
    }
  });

  test('AC-6 answers 403 forbidden_ip when the caller is not on the client IP list', async () => {
    const key = db.addClient({ id: 102, allowedIps: '203.0.113.50' });
    const { res, lolos } = await panggil({ ip: '198.51.100.14', key });
    assert.equal(lolos, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.error.code, 'forbidden_ip');
  });

  test('AC-6 lets a listed IP through when Node reports it in IPv4 mapped form', async () => {
    const key = db.addClient({ id: 103, allowedIps: '203.0.113.51' });
    const { lolos } = await panggil({ ip: '::ffff:203.0.113.51', key });
    assert.equal(lolos, true);
  });

  test('AC-6 the 121st request of a client within a minute gets 429 with Retry-After', async () => {
    const key = db.addClient({ id: 104 });
    for (let n = 1; n <= 120; n += 1) {
      const { lolos } = await panggil({ ip: '198.51.100.15', key });
      assert.equal(lolos, true, `request ${n}`);
    }
    const { res } = await panggil({ ip: '198.51.100.15', key });
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.error.code, 'rate_limited');
    assert.ok(Number(res.headers['retry-after']) >= 1 && Number(res.headers['retry-after']) <= 60);
  });

  test('AC-6 30 wrong keys block that IP for every key, while other IPs carry on', async () => {
    const key = db.addClient({ id: 105 });
    for (let n = 0; n < 30; n += 1) await panggil({ ip: '198.51.100.16', key: buatKunci() });
    const blocked = await panggil({ ip: '198.51.100.16', key });
    assert.equal(blocked.res.statusCode, 429);
    assert.ok(Number(blocked.res.headers['retry-after']) >= 1);
    const other = await panggil({ ip: '198.51.100.17', key });
    assert.equal(other.lolos, true);
  });

  test('AC-6 wrong keys from one IPv6 /64 share a single budget', async () => {
    const key = db.addClient({ id: 106 });
    for (let n = 0; n < 30; n += 1) await panggil({ ip: `2001:db8:aa:bb::${(n % 2) + 1}`, key: buatKunci() });
    assert.equal((await panggil({ ip: '2001:db8:aa:bb:ffff::99', key })).res.statusCode, 429);
    assert.equal((await panggil({ ip: '2001:db8:aa:cc::1', key })).lolos, true);
  });

  test('logs endpoint, status, row count, client, and IP for each answered request, never the key', async () => {
    const key = db.addClient({ id: 107 });
    await panggil({ ip: '198.51.100.18', path: '/registrations', key });
    await panggil({ ip: '198.51.100.18', path: '/apa-saja', key });
    await panggil({ ip: '198.51.100.18', path: '/registrations', key: buatKunci() });
    assert.deepEqual(logUntuk('198.51.100.18'), [
      { clientId: 107, endpoint: 'registrations', status: 200, rowCount: 2, ip: '198.51.100.18' },
      { clientId: 107, endpoint: 'lain', status: 200, rowCount: 2, ip: '198.51.100.18' },
      { clientId: null, endpoint: 'registrations', status: 401, rowCount: 0, ip: '198.51.100.18' },
    ]);
    const tulisan = db.state.statements.filter((s) => /api_access_log/.test(s.sql));
    assert.ok(!JSON.stringify(tulisan).includes(key));
  });

  test('does not log 429 answers', async () => {
    for (let n = 0; n < 30; n += 1) await panggil({ ip: '198.51.100.19', key: buatKunci() });
    const before = logUntuk('198.51.100.19').length;
    const { res } = await panggil({ ip: '198.51.100.19', key: buatKunci() });
    assert.equal(res.statusCode, 429);
    assert.equal(logUntuk('198.51.100.19').length, before);
  });

  // Runs last: it spends the shared budget of 300 logged 401s per minute.
  test('keeps at most 300 rows of 401s per minute, so a flood cannot swell the log', async () => {
    const before = db.state.log.filter((row) => row.status === 401).length;
    for (let ipNo = 0; ipNo < 11; ipNo += 1) {
      for (let n = 0; n < 30; n += 1) await panggil({ ip: `192.0.2.${ipNo + 1}`, key: buatKunci() });
    }
    const after = db.state.log.filter((row) => row.status === 401).length;
    assert.equal(after, 300);
    assert.ok(before + 330 > 300);
  });
});
