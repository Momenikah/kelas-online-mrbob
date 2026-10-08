// Pembatas laju jendela geser di memori proses web (sama dengan sertifikat-clone).
// Cukup untuk satu proses pm2: hitungan hilang saat restart dan tidak dibagi antar proses.
const createRateLimiter = ({ limit, windowMs, now = () => Date.now() }) => {
  const hits = new Map(); // kunci -> daftar waktu hit (ms), terlama di depan

  const fresh = (key, at) => {
    const list = hits.get(key);
    if (!list) return [];
    while (list.length && at - list[0] >= windowMs) list.shift();
    if (!list.length) hits.delete(key);
    return list;
  };

  const sweep = (at) => {
    for (const key of hits.keys()) fresh(key, at);
  };

  return {
    isLimited(key) {
      return fresh(key, now()).length >= limit;
    },
    hit(key) {
      const at = now();
      if (hits.size > 10000) sweep(at);
      const list = fresh(key, at);
      list.push(at);
      hits.set(key, list);
    },
    // Cek dan catat sekaligus, tanpa await di antaranya: permintaan bersamaan tidak bisa melewati batas.
    take(key) {
      if (this.isLimited(key)) return false;
      this.hit(key);
      return true;
    },
    // Detik sampai hit terlama keluar dari jendela (untuk header Retry-After).
    retryAfterSec(key) {
      const at = now();
      const list = fresh(key, at);
      if (list.length < limit) return 0;
      return Math.max(1, Math.ceil((list[0] + windowMs - at) / 1000));
    },
  };
};

module.exports = { createRateLimiter };
