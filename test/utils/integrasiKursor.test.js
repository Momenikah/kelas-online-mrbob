// Paging parameters and cursors of the integration API (spec 0002). covers: AC-2 (paging), AC-6 (invalid parameters)
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const {
  ParameterSalah, LIMIT_BAWAAN, LIMIT_MAKS, buatKursor, bacaKursor, bacaParameter, susunHalaman,
} = require('../../src/utils/integrasiKursor');

const ditolak = (fn, parameter) => assert.throws(fn, (err) => err instanceof ParameterSalah && err.parameter === parameter);
const kursorDari = (isi) => Buffer.from(JSON.stringify(isi)).toString('base64url');

describe('bacaParameter', () => {
  test('without parameters it starts before the first row with the default limit of 200', () => {
    assert.equal(LIMIT_BAWAAN, 200);
    assert.deepEqual(bacaParameter({}), { limit: 200, mulai: { t: '-infinity', i: 0 }, kursorMasuk: null });
  });

  test('accepts the inclusive limit bounds 1 and 500', () => {
    assert.equal(LIMIT_MAKS, 500);
    assert.equal(bacaParameter({ limit: '1' }).limit, 1);
    assert.equal(bacaParameter({ limit: '500' }).limit, 500);
  });

  test('AC-6 rejects a limit outside 1..500 or that is not a whole number', () => {
    for (const limit of ['0', '501', '1.5', '-1', 'abc', '', ' 5', '1e2']) ditolak(() => bacaParameter({ limit }), 'limit');
  });

  test('AC-6 rejects a repeated limit, which Express hands over as an array', () => {
    ditolak(() => bacaParameter({ limit: ['5', '6'] }), 'limit');
  });

  test('reads since without a zone as UTC and skips rows stamped exactly at since', () => {
    const p = bacaParameter({ since: '2026-10-07T06:10:22' });
    assert.deepEqual(p.mulai, { t: '2026-10-07T06:10:22.000Z', i: Number.MAX_SAFE_INTEGER });
    assert.equal(p.kursorMasuk, null);
  });

  test('converts since with an offset to UTC', () => {
    assert.equal(bacaParameter({ since: '2026-10-07T13:10:22+07:00' }).mulai.t, '2026-10-07T06:10:22.000Z');
  });

  test('reads a date only since as midnight UTC', () => {
    assert.equal(bacaParameter({ since: '2026-10-07' }).mulai.t, '2026-10-07T00:00:00.000Z');
  });

  test('AC-6 rejects since values that are not a real moment', () => {
    for (const since of ['kemarin', '', '1696600000', '2026-02-30', '2026-13-01', '2026-10-07T25:00:00Z', '2026-10-07T10:61']) {
      ditolak(() => bacaParameter({ since }), 'since');
    }
  });

  test('a cursor wins over since and is handed back as the incoming cursor', () => {
    const cursor = buatKursor({ t: '2026-10-07T06:10:22.123456Z', i: 42 });
    assert.deepEqual(bacaParameter({ cursor, since: '2020-01-01', limit: '7' }), {
      limit: 7, mulai: { t: '2026-10-07T06:10:22.123456Z', i: 42 }, kursorMasuk: cursor,
    });
  });
});

describe('bacaKursor', () => {
  test('reads back exactly what buatKursor wrote, microseconds included', () => {
    const isi = { t: '2026-10-07T06:10:22.123456Z', i: 9007199254740991 };
    assert.deepEqual(bacaKursor(buatKursor(isi)), isi);
  });

  test('AC-6 rejects text that is not a cursor this API wrote', () => {
    const rusak = [
      'rusak!!', // not base64url
      'a'.repeat(201), // longer than any real cursor
      Buffer.from('bukan json').toString('base64url'),
      kursorDari([1, 2]),
      kursorDari({ i: 1 }),
      kursorDari({ t: '2026-10-07T06:10:22Z', i: 1.5 }),
      kursorDari({ t: '2026-10-07T06:10:22Z', i: -1 }),
      kursorDari({ t: '2026-10-07 06:10:22', i: 1 }),
      kursorDari({ t: '2026-02-30T00:00:00Z', i: 1 }),
      kursorDari({ t: '-infinity', i: 0 }),
    ];
    for (const teks of rusak) ditolak(() => bacaKursor(teks), 'cursor');
  });

  test('AC-6 rejects a repeated cursor parameter', () => {
    const cursor = buatKursor({ t: '2026-10-07T06:10:22Z', i: 1 });
    ditolak(() => bacaParameter({ cursor: [cursor, cursor] }), 'cursor');
  });
});

describe('susunHalaman', () => {
  const kunci = (b) => ({ t: b.t, i: b.id });
  const baris = (n) => Array.from({ length: n }, (_, k) => ({ id: k + 1, t: `2026-10-07T06:10:2${k}.000000Z` }));

  test('AC-2 with one row more than the limit it reports more and points the cursor at the last row shown', () => {
    const h = susunHalaman(baris(4), 3, null, kunci);
    assert.deepEqual(h.baris.map((b) => b.id), [1, 2, 3]);
    assert.equal(h.hasMore, true);
    assert.deepEqual(bacaKursor(h.nextCursor), { t: '2026-10-07T06:10:22.000000Z', i: 3 });
  });

  test('AC-2 a short last page reports no more rows and still returns a cursor for later polling', () => {
    const h = susunHalaman(baris(2), 3, null, kunci);
    assert.equal(h.hasMore, false);
    assert.deepEqual(bacaKursor(h.nextCursor), { t: '2026-10-07T06:10:21.000000Z', i: 2 });
  });

  test('an empty page hands the incoming cursor back, so the caller keeps its place', () => {
    const masuk = buatKursor({ t: '2026-10-07T06:10:22Z', i: 5 });
    assert.deepEqual(susunHalaman([], 3, masuk, kunci), { baris: [], hasMore: false, nextCursor: masuk });
  });

  test('an empty first page has no cursor', () => {
    assert.deepEqual(susunHalaman([], 3, null, kunci), { baris: [], hasMore: false, nextCursor: null });
  });
});
