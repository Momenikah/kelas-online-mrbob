// /api/integrasi/v1 routes and controller over real HTTP, with the database faked at its boundary. What the lists
// contain is proven against a real database in test/e2e/integrasi-journey.test.js. covers: AC-1, AC-6
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const db = require('../helpers/fakeDatabase');
const router = require('../../src/routes/integrasi');

let server;
let base;
let key;

before(async () => {
  key = db.addClient({ id: 1, name: 'KPI Ads' });
  const app = express();
  app.use('/api/integrasi/v1', router);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/integrasi/v1`;
});

after(() => new Promise((resolve) => server.close(resolve)));

const get = async (path, { auth = true, method = 'GET' } = {}) => {
  const res = await fetch(base + path, { method, headers: auth ? { Authorization: `Bearer ${key}` } : {} });
  return { status: res.status, body: await res.json(), type: res.headers.get('content-type') };
};

describe('/api/integrasi/v1', () => {
  test('AC-1 every address answers 401 JSON without a key', async () => {
    for (const path of ['/ping', '/registrations', '/approved-transfers', '/deleted-registrations', '/tidak-ada']) {
      const res = await get(path, { auth: false });
      assert.equal(res.status, 401, path);
      assert.equal(res.body.error.code, 'unauthorized', path);
      assert.equal(res.body.data, undefined, path);
    }
  });

  test('AC-1 a key in the query string is ignored', async () => {
    const res = await get(`/ping?api_key=${key}`, { auth: false });
    assert.equal(res.status, 401);
  });

  test('/ping names the client and reports server time in UTC', async () => {
    const res = await get('/ping');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.client, 'KPI Ads');
    assert.match(res.body.serverTime, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  test('each list answers with the same envelope', async () => {
    for (const path of ['/registrations', '/approved-transfers', '/deleted-registrations']) {
      const res = await get(`${path}?limit=5`);
      assert.equal(res.status, 200, path);
      assert.deepEqual(Object.keys(res.body).sort(), ['data', 'hasMore', 'nextCursor', 'serverTime'], path);
      assert.deepEqual(res.body.data, [], path);
      assert.equal(res.body.hasMore, false, path);
    }
  });

  test('AC-6 each list answers 400 invalid_parameter naming the bad parameter', async () => {
    for (const path of ['/registrations', '/approved-transfers', '/deleted-registrations']) {
      for (const [qs, parameter] of [['limit=0', 'limit'], ['since=kemarin', 'since'], ['cursor=rusak!!', 'cursor']]) {
        const res = await get(`${path}?${qs}`);
        assert.equal(res.status, 400, `${path}?${qs}`);
        assert.equal(res.body.error.code, 'invalid_parameter');
        assert.equal(res.body.error.parameter, parameter);
      }
    }
  });

  test('unknown addresses and write methods answer JSON 404, not an HTML page', async () => {
    for (const [path, method] of [['/tidak-ada', 'GET'], ['/registrations', 'POST'], ['/registrations', 'DELETE']]) {
      const res = await get(path, { method });
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal(res.body.error.code, 'not_found');
      assert.match(res.type, /application\/json/);
    }
  });
});
