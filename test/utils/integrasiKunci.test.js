// API keys and IP lists of the integration API (spec 0002). covers: AC-1 (keys), AC-6 (IP list)
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {
  buatKunci, hashKunci, awalanKunci, bacaKunci, ipBaku, ipDiizinkan, rapikanDaftarIp,
} = require('../../src/utils/integrasiKunci');

describe('buatKunci, hashKunci, awalanKunci', () => {
  test('makes a kelas_ key with 32 random bytes, different every time', () => {
    const a = buatKunci();
    const b = buatKunci();
    assert.match(a, /^kelas_[A-Za-z0-9_-]{43}$/);
    assert.notEqual(a, b);
  });

  test('stores a SHA-256 hex digest, never the key itself', () => {
    const kunci = buatKunci();
    const hash = hashKunci(kunci);
    assert.equal(hash, crypto.createHash('sha256').update(kunci).digest('hex'));
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.ok(!hash.includes(kunci.slice(6)));
  });

  test('shows only the first 12 characters as the prefix', () => {
    assert.equal(awalanKunci('kelas_ABCDEFGHIJKLMNOP'), 'kelas_ABCDEF');
  });
});

describe('bacaKunci', () => {
  const kunci = buatKunci();

  test('AC-1 reads the key from Authorization: Bearer, any letter case', () => {
    assert.equal(bacaKunci({ headers: { authorization: `Bearer ${kunci}` } }), kunci);
    assert.equal(bacaKunci({ headers: { authorization: `bearer   ${kunci}  ` } }), kunci);
  });

  test('AC-1 reads the key from X-API-Key and trims it', () => {
    assert.equal(bacaKunci({ headers: { 'x-api-key': ` ${kunci} ` } }), kunci);
  });

  test('X-API-Key wins when both headers are sent', () => {
    const lain = buatKunci();
    assert.equal(bacaKunci({ headers: { 'x-api-key': kunci, authorization: `Bearer ${lain}` } }), kunci);
  });

  test('AC-1 ignores a key in the query string, because addresses end up in proxy logs', () => {
    assert.equal(bacaKunci({ headers: {}, query: { api_key: kunci } }), null);
  });

  test('AC-1 refuses malformed keys, including a sertifikat-clone key and Basic auth', () => {
    for (const authorization of [
      `Bearer mrbob_${'a'.repeat(43)}`, `Bearer ${kunci.slice(0, -1)}`, `Bearer ${kunci}x`, `Basic ${kunci}`, kunci, 'Bearer ',
    ]) {
      assert.equal(bacaKunci({ headers: { authorization } }), null, authorization);
    }
    assert.equal(bacaKunci({}), null);
    assert.equal(bacaKunci(undefined), null);
  });
});

describe('ipBaku', () => {
  test('reads an IPv4 mapped IPv6 address as the plain IPv4 address', () => {
    assert.equal(ipBaku('::ffff:203.0.113.9'), '203.0.113.9');
  });

  test('writes IPv6 in one canonical form', () => {
    assert.equal(ipBaku('2001:0DB8:0000::0001'), '2001:db8::1');
  });

  test('returns an empty string for anything that is not an IP', () => {
    for (const nilai of ['bukan-ip', '10.0.0.0/24', '', null, undefined, '999.1.1.1']) assert.equal(ipBaku(nilai), '');
  });
});

describe('ipDiizinkan', () => {
  test('an empty list allows any caller', () => {
    assert.equal(ipDiizinkan(null, '198.51.100.1'), true);
    assert.equal(ipDiizinkan('', '2001:db8::1'), true);
  });

  test('AC-6 allows a listed IP and refuses one that is not listed', () => {
    assert.equal(ipDiizinkan('198.51.100.1, 2001:db8::1', '198.51.100.1'), true);
    assert.equal(ipDiizinkan('198.51.100.1, 2001:db8::1', '2001:DB8:0::1'), true);
    assert.equal(ipDiizinkan('198.51.100.1', '198.51.100.2'), false);
  });

  test('AC-6 matches the IPv4 mapped form Node reports for IPv4 callers', () => {
    assert.equal(ipDiizinkan('198.51.100.1', '::ffff:198.51.100.1'), true);
  });

  test('AC-6 refuses a caller without a readable IP when a list is set', () => {
    assert.equal(ipDiizinkan('198.51.100.1', ''), false);
    assert.equal(ipDiizinkan('198.51.100.1', undefined), false);
  });
});

describe('rapikanDaftarIp', () => {
  test('empty text or "kosong" clears the list', () => {
    for (const teks of ['', '  ', 'kosong', 'KOSONG', null]) assert.equal(rapikanDaftarIp(teks), null);
  });

  test('normalises, trims, and removes duplicates', () => {
    assert.equal(rapikanDaftarIp(' 198.51.100.1 ,198.51.100.1,::ffff:198.51.100.1, 2001:0db8::0001 '), '198.51.100.1,2001:db8::1');
  });

  test('refuses ranges and names, naming the bad entry', () => {
    assert.throws(() => rapikanDaftarIp('198.51.100.0/24'), /198\.51\.100\.0\/24/);
    assert.throws(() => rapikanDaftarIp('198.51.100.1,server-kpi'), /server-kpi/);
  });
});
