// API integrasi (spec 0002): tabel, kolom, trigger, dan indeks. Dijalankan sekali per proses saat boot, aman diulang.
//
// Perubahan pendaftaran dilacak lewat trigger, bukan lewat setiap query UPDATE: admin, konfirmasi transfer, dan loyalty
// mengubah member_registrations dari tempat yang berbeda, dan satu UPDATE yang lupa mengisi updated_at akan membuat
// server lain tidak pernah melihat perubahannya. Penghapusan juga lewat trigger karena pendaftaran hilang lewat cascade
// saat user dihapus, jadi kode aplikasi tidak pernah melihat baris pendaftarannya.
const { ensureRenewalRequestsTable } = require('./renewalRequests');

let siap = null;

const buat = async (query) => {
  await ensureRenewalRequestsTable(query);

  // Waktu perubahan terakhir pendaftaran. Data lama diisi dari waktu konfirmasi atau waktu daftar, SEBELUM trigger
  // dibuat, supaya isian awal ini tidak ikut diganti now() oleh trigger.
  await query('ALTER TABLE member_registrations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ');
  await query(`
    UPDATE member_registrations
    SET updated_at = COALESCE(confirmed_at, created_at, now()) AT TIME ZONE current_setting('TimeZone')
    WHERE updated_at IS NULL
  `);
  await query('ALTER TABLE member_registrations ALTER COLUMN updated_at SET DEFAULT now()');
  await query(`
    CREATE OR REPLACE FUNCTION integrasi_set_updated_at() RETURNS trigger AS $$
    BEGIN
      NEW.updated_at := now();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);
  // UPDATE yang tidak mengubah apa pun tidak menggeser waktu, supaya server lain tidak menerima baris yang sama lagi.
  await query(`
    CREATE OR REPLACE TRIGGER member_registrations_updated_at
    BEFORE UPDATE ON member_registrations
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
    EXECUTE FUNCTION integrasi_set_updated_at()
  `);

  // Tanda pendaftaran yang dihapus. Gagal menulis tanda tidak boleh menggagalkan hapus.
  await query(`
    CREATE TABLE IF NOT EXISTS registration_deletions (
      id BIGSERIAL PRIMARY KEY,
      registration_db_id INTEGER NOT NULL,
      registration_code VARCHAR(40) NOT NULL,
      deleted_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await query('CREATE INDEX IF NOT EXISTS registration_deletions_deleted_at ON registration_deletions (deleted_at, id)');
  await query(`
    CREATE OR REPLACE FUNCTION integrasi_catat_hapus() RETURNS trigger AS $$
    BEGIN
      BEGIN
        INSERT INTO registration_deletions (registration_db_id, registration_code) VALUES (OLD.id, OLD.registration_code);
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'integrasi: tanda hapus pendaftaran % gagal ditulis: %', OLD.id, SQLERRM;
      END;
      RETURN OLD;
    END;
    $$ LANGUAGE plpgsql
  `);
  await query(`
    CREATE OR REPLACE TRIGGER member_registrations_deleted
    AFTER DELETE ON member_registrations
    FOR EACH ROW EXECUTE FUNCTION integrasi_catat_hapus()
  `);

  // Pemegang kunci API. Yang disimpan hanya hash SHA-256 kunci dan 12 huruf awalnya.
  await query(`
    CREATE TABLE IF NOT EXISTS api_clients (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      key_prefix VARCHAR(16) NOT NULL,
      key_hash CHAR(64) NOT NULL UNIQUE,
      allowed_ips TEXT,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_used_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ
    )
  `);
  // Jejak pengambilan data: siapa, alamat mana, berapa baris. Tanpa kunci dan tanpa isi jawaban.
  await query(`
    CREATE TABLE IF NOT EXISTS api_access_log (
      id BIGSERIAL PRIMARY KEY,
      client_id INTEGER,
      endpoint VARCHAR(40) NOT NULL,
      status SMALLINT NOT NULL,
      row_count INTEGER NOT NULL DEFAULT 0,
      ip VARCHAR(64),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await query('CREATE INDEX IF NOT EXISTS api_access_log_created_at ON api_access_log (created_at)');

  await query('CREATE INDEX IF NOT EXISTS member_registrations_updated ON member_registrations (updated_at, id)');
  await query('CREATE INDEX IF NOT EXISTS renewal_requests_member ON renewal_requests (member_id)');
};

const ensureIntegrasiSchema = (query) => {
  if (!siap) siap = buat(query).catch((err) => { siap = null; throw err; });
  return siap;
};

module.exports = { ensureIntegrasiSchema };
