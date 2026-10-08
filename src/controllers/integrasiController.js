// API integrasi untuk server lain (spec 0002): empat alamat baca saja. Tidak ada alamat di sini yang menulis ke
// member_registrations atau renewal_requests.
const { query } = require('../config/database');
const { galat } = require('../middleware/integrasiAuth');
const { ParameterSalah, bacaParameter } = require('../utils/integrasiKursor');
const { ensureIntegrasiSchema } = require('../utils/integrasiSchema');
const data = require('../utils/integrasiData');

// GET /ping: kunci dan sambungan bisa diuji tanpa menarik data pribadi.
const ping = async (req, res) => {
  try {
    res.json({ ok: true, client: req.apiClient.name, serverTime: await data.waktuServer(query) });
  } catch (err) {
    console.error('Integrasi ping gagal:', err.message);
    galat(res, 500, 'server_error', 'Terjadi kesalahan server.');
  }
};

// Tiga daftar memakai parameter (since, cursor, limit) dan amplop jawaban yang sama.
const daftar = (nama, ambil) => async (req, res) => {
  let parameter;
  try {
    parameter = bacaParameter(req.query);
  } catch (err) {
    if (err instanceof ParameterSalah) return galat(res, 400, 'invalid_parameter', err.message, { parameter: err.parameter });
    throw err;
  }
  try {
    await ensureIntegrasiSchema(query);
    // serverTime dibaca sebelum datanya: pemanggil yang memakainya sebagai `since` membaca ulang sedikit, tidak melewati.
    const serverTime = await data.waktuServer(query);
    const halaman = await ambil(query, parameter);
    res.locals.rowCount = halaman.baris.length;
    return res.json({ data: halaman.baris, nextCursor: halaman.nextCursor, hasMore: halaman.hasMore, serverTime });
  } catch (err) {
    console.error(`Integrasi ${nama} gagal:`, err.message);
    return galat(res, 500, 'server_error', 'Terjadi kesalahan server.');
  }
};

module.exports = {
  ping,
  registrations: daftar('registrations', data.daftarPendaftaran),
  approvedTransfers: daftar('approved-transfers', data.daftarTransfer),
  deletedRegistrations: daftar('deleted-registrations', data.daftarHapus),
};
