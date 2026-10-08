// API integrasi untuk server lain (spec 0002, pola spec 0007 sertifikat-clone): pintu masuk /api/integrasi/v1.
// Urutan: batas kunci salah per IP, kunci, daftar IP klien, batas laju per kunci. Setiap permintaan yang tidak
// ditolak batas laju dicatat di api_access_log setelah jawabannya terkirim. Kunci tidak pernah dicatat.
//
// IP: produksi berada di belakang Cloudflare dan nginx sudah menerjemahkan CF-Connecting-IP ke $remote_addr
// (real_ip di tingkat http), lalu Express membaca X-Forwarded-For lewat trust proxy. Jadi req.ip = IP pemanggil asli.
const net = require('net');
const { query } = require('../config/database');
const { createRateLimiter } = require('../utils/rateLimiter');
const { bacaKunci, hashKunci, ipBaku, ipDiizinkan } = require('../utils/integrasiKunci');
const { ensureIntegrasiSchema } = require('../utils/integrasiSchema');

const SEMENIT = 60 * 1000;
const lajuKlien = createRateLimiter({ limit: 120, windowMs: SEMENIT }); // per kunci
const lajuGagal = createRateLimiter({ limit: 30, windowMs: SEMENIT }); // kunci salah per IP, IPv6 per /64
const lajuLogGagal = createRateLimiter({ limit: 300, windowMs: SEMENIT }); // baris log 401 dari semua IP
const ALAMAT = ['ping', 'registrations', 'approved-transfers', 'deleted-registrations'];

const galat = (res, status, code, message, tambahan = {}) => res.status(status).json({ error: { code, message, ...tambahan } });

// IPv6: satu pelanggan biasanya memegang satu /64 penuh, jadi batas kunci salah dihitung per /64.
const kunciIp = (ip) => {
  if (!net.isIPv6(ip)) return ip || 'unknown';
  const [head, tail = ''] = ip.split('::');
  const kiri = head ? head.split(':') : [];
  const kanan = ip.includes('::') ? (tail ? tail.split(':') : []) : [];
  const isi = ip.includes('::') ? Array(8 - kiri.length - kanan.length).fill('0') : [];
  return `${[...kiri, ...isi, ...kanan].slice(0, 4).map((h) => h.padStart(4, '0').toLowerCase()).join(':')}::/64`;
};

const catat = (req, res) => {
  // Serangan tidak boleh membengkakkan tabel log: 429 tidak dicatat, dan baris 401 dari semua IP dibatasi.
  if (res.statusCode === 429) return;
  if (res.statusCode === 401 && !lajuLogGagal.take('semua')) return;
  const i = req.integrasi;
  query(
    'INSERT INTO api_access_log (client_id, endpoint, status, row_count, ip) VALUES ($1, $2, $3, $4, $5)',
    [i.clientId, i.endpoint, res.statusCode, res.locals.rowCount || 0, i.ip || null]
  ).catch((err) => console.error('Integrasi log gagal:', err.message));
};

const integrasiAuth = async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const ip = ipBaku(req.ip);
  const ipKunci = kunciIp(ip);
  const bagian = req.path.split('/')[1] || '';
  req.integrasi = { ip, clientId: null, endpoint: ALAMAT.includes(bagian) ? bagian : 'lain' };

  if (lajuGagal.isLimited(ipKunci)) {
    res.set('Retry-After', String(lajuGagal.retryAfterSec(ipKunci)));
    return galat(res, 429, 'rate_limited', 'Terlalu banyak percobaan dengan kunci yang salah. Coba lagi nanti.');
  }
  res.on('finish', () => catat(req, res));

  const kunci = bacaKunci(req);
  let klien = null;
  if (kunci) {
    try {
      await ensureIntegrasiSchema(query);
      const found = await query(
        'SELECT id, name, allowed_ips FROM api_clients WHERE key_hash = $1 AND is_active AND revoked_at IS NULL',
        [hashKunci(kunci)]
      );
      klien = found.rows[0] || null;
    } catch (err) {
      console.error('Integrasi kunci gagal dibaca:', err.message);
      return galat(res, 500, 'server_error', 'Terjadi kesalahan server.');
    }
  }
  if (!klien) {
    lajuGagal.hit(ipKunci);
    return galat(res, 401, 'unauthorized', 'Kunci API tidak ada atau tidak sah. Kirim lewat header Authorization: Bearer <kunci> atau X-API-Key.');
  }
  req.integrasi.clientId = klien.id;
  if (!ipDiizinkan(klien.allowed_ips, ip)) {
    return galat(res, 403, 'forbidden_ip', 'Kunci ini tidak boleh dipakai dari alamat IP ini.');
  }
  if (!lajuKlien.take(klien.id)) {
    res.set('Retry-After', String(lajuKlien.retryAfterSec(klien.id)));
    return galat(res, 429, 'rate_limited', 'Batas 120 permintaan per menit terlampaui. Coba lagi nanti.');
  }
  req.apiClient = { id: klien.id, name: klien.name };
  // Paling sering sekali per menit per klien; gagal di sini tidak mengganggu permintaan.
  query(
    "UPDATE api_clients SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')",
    [klien.id]
  ).catch((err) => console.error('Integrasi last_used_at gagal:', err.message));
  return next();
};

module.exports = { integrasiAuth, galat };
