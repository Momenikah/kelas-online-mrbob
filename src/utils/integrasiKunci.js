// API integrasi (spec 0002): kunci klien dan daftar IP. Bagian murni, tanpa database.
// Kunci = "kelas_" + 32 byte acak (base64url). Awalannya beda dari kunci sertifikat-clone ("mrbob_") supaya
// pemegang dua kunci tidak tertukar. Yang disimpan di api_clients hanya hash SHA-256 dan 12 huruf awalnya.
const crypto = require('crypto');
const net = require('net');

const POLA_KUNCI = /^kelas_[A-Za-z0-9_-]{43}$/;

const buatKunci = () => `kelas_${crypto.randomBytes(32).toString('base64url')}`;
const hashKunci = (kunci) => crypto.createHash('sha256').update(String(kunci)).digest('hex');
const awalanKunci = (kunci) => String(kunci).slice(0, 12);

// Kunci dari header X-API-Key atau Authorization: Bearer. Kunci di alamat (query) sengaja tidak dibaca karena
// alamat masuk ke log nginx dan Cloudflare.
const bacaKunci = (req) => {
  const headers = (req && req.headers) || {};
  let calon = null;
  if (typeof headers['x-api-key'] === 'string') calon = headers['x-api-key'].trim();
  else if (typeof headers.authorization === 'string') {
    const m = headers.authorization.match(/^Bearer\s+(.+)$/i);
    if (m) calon = m[1].trim();
  }
  return calon && POLA_KUNCI.test(calon) ? calon : null;
};

// Bentuk baku satu IP supaya "::ffff:1.2.3.4" dan "1.2.3.4" terbaca sama; '' bila bukan IP.
const ipBaku = (nilai) => {
  let ip = String(nilai || '').trim();
  if (ip.toLowerCase().startsWith('::ffff:') && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  if (net.isIPv4(ip)) return ip;
  if (net.isIPv6(ip)) return new URL(`http://[${ip}]`).hostname.slice(1, -1);
  return '';
};

// allowedIps: isi kolom api_clients.allowed_ips (dipisah koma). Kosong = IP mana pun.
const ipDiizinkan = (allowedIps, ip) => {
  const daftar = String(allowedIps || '').split(',').map(ipBaku).filter(Boolean);
  if (!daftar.length) return true;
  const asal = ipBaku(ip);
  return !!asal && daftar.includes(asal);
};

// Untuk perintah kelola kunci. '' atau "kosong" = hapus daftar.
const rapikanDaftarIp = (teks) => {
  const isi = String(teks || '').trim();
  if (!isi || isi.toLowerCase() === 'kosong') return null;
  const hasil = [];
  for (const bagian of isi.split(',').map((b) => b.trim()).filter(Boolean)) {
    const ip = ipBaku(bagian);
    if (!ip) throw new Error(`Bukan alamat IP: ${bagian} (tulis IP satu per satu, rentang seperti /24 belum didukung)`);
    if (!hasil.includes(ip)) hasil.push(ip);
  }
  return hasil.length ? hasil.join(',') : null;
};

module.exports = { buatKunci, hashKunci, awalanKunci, bacaKunci, ipBaku, ipDiizinkan, rapikanDaftarIp };
