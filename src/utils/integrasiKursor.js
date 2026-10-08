// API integrasi (spec 0002): kursor dan parameter daftar, sama dengan sertifikat-clone. Bagian murni.
// Setiap daftar urut (waktu, id). Kursor = base64url dari { t, i }: waktu UTC presisi mikrodetik (teks dari
// database, tanpa pembulatan) dan id baris terakhir halaman. Halaman berikutnya = baris dengan (waktu, id) > (t, i).

class ParameterSalah extends Error {
  constructor(parameter, message) {
    super(message);
    this.parameter = parameter;
  }
}

const LIMIT_BAWAAN = 200;
const LIMIT_MAKS = 500;
const POLA_T = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?Z$/;
const POLA_SINCE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

// Tanggal dan jam yang benar benar ada (30 Februari atau jam 25 ditolak di sini, bukan di database).
const waktuAda = (y, mo, d, h = '00', mi = '00', s = '00') => {
  const [Y, M, D, H, MI, S] = [y, mo, d, h, mi, s].map(Number);
  if (M < 1 || M > 12 || D < 1 || H > 23 || MI > 59 || S > 59) return false;
  const t = new Date(Date.UTC(Y, M - 1, D));
  return t.getUTCFullYear() === Y && t.getUTCMonth() === M - 1 && t.getUTCDate() === D;
};

const buatKursor = ({ t, i }) => Buffer.from(JSON.stringify({ t, i })).toString('base64url');

const bacaKursor = (teks) => {
  const tolak = () => { throw new ParameterSalah('cursor', 'cursor tidak dikenali. Pakai nilai nextCursor dari jawaban sebelumnya.'); };
  if (typeof teks !== 'string' || !teks || teks.length > 200 || !/^[A-Za-z0-9_-]+$/.test(teks)) tolak();
  let isi;
  try { isi = JSON.parse(Buffer.from(teks, 'base64url').toString('utf8')); } catch (e) { tolak(); }
  if (!isi || typeof isi !== 'object' || Array.isArray(isi) || typeof isi.t !== 'string' || !Number.isInteger(isi.i) || isi.i < 0) tolak();
  const m = isi.t.match(POLA_T);
  if (!m || !waktuAda(m[1], m[2], m[3], m[4], m[5], m[6])) tolak();
  return { t: isi.t, i: isi.i };
};

// since: ISO 8601. Tanpa zona waktu dianggap UTC.
const bacaSince = (teks) => {
  const tolak = () => { throw new ParameterSalah('since', 'since harus waktu ISO 8601, contoh 2026-10-07T06:10:22Z.'); };
  if (typeof teks !== 'string') tolak();
  const m = teks.match(POLA_SINCE);
  if (!m || !waktuAda(m[1], m[2], m[3], m[4], m[5], m[6])) tolak();
  const adaJam = m[4] !== undefined;
  const ms = Date.parse(adaJam && !m[8] ? `${teks}Z` : teks);
  if (Number.isNaN(ms)) tolak();
  return new Date(ms).toISOString();
};

// query: req.query. Hasil: { limit, mulai: { t, i }, kursorMasuk }. cursor mengalahkan since.
const bacaParameter = (query) => {
  const q = query || {};
  let limit = LIMIT_BAWAAN;
  if (q.limit !== undefined) {
    if (typeof q.limit !== 'string' || !/^\d+$/.test(q.limit) || Number(q.limit) < 1 || Number(q.limit) > LIMIT_MAKS) {
      throw new ParameterSalah('limit', `limit harus bilangan bulat 1 sampai ${LIMIT_MAKS}.`);
    }
    limit = Number(q.limit);
  }
  if (q.cursor !== undefined) return { limit, mulai: bacaKursor(q.cursor), kursorMasuk: q.cursor };
  // "Sesudah waktu itu": id terbesar membuat baris tepat pada waktu since tidak ikut.
  if (q.since !== undefined) return { limit, mulai: { t: bacaSince(q.since), i: Number.MAX_SAFE_INTEGER }, kursorMasuk: null };
  return { limit, mulai: { t: '-infinity', i: 0 }, kursorMasuk: null };
};

// baris: hasil kueri yang mengambil limit + 1 baris. kunciDari(baris) memberi { t, i } baris itu.
const susunHalaman = (baris, limit, kursorMasuk, kunciDari) => {
  const hasMore = baris.length > limit;
  const halaman = hasMore ? baris.slice(0, limit) : baris;
  const nextCursor = halaman.length ? buatKursor(kunciDari(halaman[halaman.length - 1])) : (kursorMasuk || null);
  return { baris: halaman, hasMore, nextCursor };
};

module.exports = { ParameterSalah, LIMIT_BAWAAN, LIMIT_MAKS, buatKursor, bacaKursor, bacaParameter, susunHalaman };
