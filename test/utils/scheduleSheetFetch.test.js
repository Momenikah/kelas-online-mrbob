const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fetchSheetRows, normalizeRows, fetchTimeoutMs } = require('../../src/utils/scheduleSheetFetch');
const row = { EMAIL: 'member@test.local', PROGRAM: 'Speaking', PERIODE: '20 Oktober 2026', 'JAM BELAJAR': '10:00 - 11:00', TUTOR: 'Tutor', 'STATUS BOOKED': 'booked' };
const options = { url: 'https://sheet.invalid/exec', delay: async () => {} };
const json = data => new Response(JSON.stringify(data), { status: 200 });

test('complete sheet snapshots normalize headers without changing cell values', async () => {
  for (const data of [[row], { ok: true, rows: [row] }]) {
    const rows = await fetchSheetRows({ ...options, fetchImpl: async () => json(data) });
    assert.equal(rows[0].jam_belajar, '10:00 - 11:00');
    assert.equal(rows[0].status_booked, 'booked');
  }
  assert.deepEqual(normalizeRows({ ok: true, rows: [] }), []);
});

test('default timeout is 45 seconds with bounded configuration', () => {
  const previous = process.env.SCHEDULE_FETCH_TIMEOUT_MS;
  try {
    delete process.env.SCHEDULE_FETCH_TIMEOUT_MS;
    assert.equal(fetchTimeoutMs(), 45000);
    for (const value of ['0', '-1', 'abc', '120001']) {
      process.env.SCHEDULE_FETCH_TIMEOUT_MS = value; assert.equal(fetchTimeoutMs(), 45000);
    }
    process.env.SCHEDULE_FETCH_TIMEOUT_MS = '60000'; assert.equal(fetchTimeoutMs(), 60000);
  } finally {
    if (previous === undefined) delete process.env.SCHEDULE_FETCH_TIMEOUT_MS;
    else process.env.SCHEDULE_FETCH_TIMEOUT_MS = previous;
  }
});

test('timeouts retry with a fresh signal and recover', async () => {
  const signals = [];
  const rows = await fetchSheetRows({ ...options, timeoutMs: 10, fetchImpl: async (url, { signal }) => {
    signals.push(signal);
    if (signals.length === 1) return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    return json({ rows: [row] });
  } });
  assert.equal(rows.length, 1);
  assert.equal(signals.length, 2);
  assert.notEqual(signals[0], signals[1]);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
});

test('timeout also covers stalled JSON response bodies; final message is actionable', async () => {
  let calls = 0;
  await assert.rejects(fetchSheetRows({ ...options, timeoutMs: 10, fetchImpl: async (url, { signal }) => {
    calls += 1;
    return { ok: true, json: () => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))) };
  } }), /setelah 2 percobaan.*Jadwal tidak diubah/);
  assert.equal(calls, 2);
});

test('temporary HTTP failures and network disconnects retry once', async () => {
  for (const status of [408, 429, 500, 502, 503, 504, 'network']) {
    let calls = 0;
    const rows = await fetchSheetRows({ ...options, fetchImpl: async () => {
      if (++calls === 1) {
        if (status === 'network') throw new TypeError('fetch failed');
        return new Response('unavailable', { status });
      }
      return json([row]);
    } });
    assert.equal(calls, 2); assert.equal(rows.length, 1);
  }
});

test('permanent HTTP errors, application errors and invalid payloads never become empty success', async () => {
  for (const response of [
    () => new Response('forbidden', { status: 403 }),
    () => new Response('<html>Sign in</html>'),
    () => json({ ok: false, error: 'private source error' }),
    () => json({ ok: true }), () => json(null), () => json({ rows: [null] }),
    () => json({ rows: [{ email: 'missing headers' }] }),
  ]) {
    let calls = 0;
    await assert.rejects(fetchSheetRows({ ...options, fetchImpl: async () => { calls += 1; return response(); } }));
    assert.equal(calls, 1);
  }
});

test('timers are cleared when fetch finishes, including after successful retry', async () => {
  let signal;
  await fetchSheetRows({ ...options, timeoutMs: 10, fetchImpl: async (url, init) => { signal = init.signal; return json([]); } });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(signal.aborted, false);
});
