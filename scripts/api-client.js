// Kelola kunci API integrasi (spec 0002). Dijalankan dari folder proyek:
//   node scripts/api-client.js buat "KPI Ads" [--ips=1.2.3.4,5.6.7.8] [--ke-berkas=/root/kunci-kpi-ads-kelasonline.txt]
//   node scripts/api-client.js daftar
//   node scripts/api-client.js cabut <id>
//   node scripts/api-client.js ips <id> <ip,ip|kosong>
// Nilai kunci hanya muncul SEKALI saat dibuat: di layar, atau di berkas berizin 600 bila --ke-berkas dipakai (layar
// lalu hanya menampilkan awalannya). Database menyimpan hash SHA-256 dan 12 huruf awal, jadi kunci yang hilang tidak
// bisa dibaca lagi: cabut lalu buat yang baru.
require('dotenv').config();
const fs = require('fs');
const { pool, query } = require('../src/config/database');
const { ensureIntegrasiSchema } = require('../src/utils/integrasiSchema');
const { buatKunci, hashKunci, awalanKunci, rapikanDaftarIp } = require('../src/utils/integrasiKunci');

const [perintah, ...sisa] = process.argv.slice(2);
const opsi = Object.fromEntries(sisa.filter((a) => a.startsWith('--')).map((a) => {
  const [k, ...v] = a.slice(2).split('=');
  return [k, v.join('=')];
}));
const argumen = sisa.filter((a) => !a.startsWith('--'));
const wib = (d) => (d ? new Date(d).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '-');

const jalankan = async () => {
  await ensureIntegrasiSchema(query);

  if (perintah === 'buat') {
    const nama = String(argumen[0] || '').trim();
    if (!nama || nama.length > 100) throw new Error('Nama klien wajib diisi (maksimal 100 huruf), contoh: buat "KPI Ads"');
    const ips = opsi.ips === undefined ? null : rapikanDaftarIp(opsi.ips);
    if (opsi['ke-berkas'] !== undefined && !opsi['ke-berkas']) throw new Error('--ke-berkas butuh nama berkas');
    if (opsi['ke-berkas'] && fs.existsSync(opsi['ke-berkas'])) {
      throw new Error(`Berkas ${opsi['ke-berkas']} sudah ada. Pakai nama lain supaya kunci lama tidak tertimpa.`);
    }
    const kunci = buatKunci();
    const res = await query(
      'INSERT INTO api_clients (name, key_prefix, key_hash, allowed_ips) VALUES ($1, $2, $3, $4) RETURNING id',
      [nama, awalanKunci(kunci), hashKunci(kunci), ips]
    );
    console.log(`Klien dibuat: id ${res.rows[0].id}, nama "${nama}", awalan ${awalanKunci(kunci)}, IP ${ips || 'mana pun'}`);
    if (opsi['ke-berkas']) {
      fs.writeFileSync(opsi['ke-berkas'], `${kunci}\n`, { mode: 0o600, flag: 'wx' });
      console.log(`Kunci ditulis ke ${opsi['ke-berkas']} (izin 600). Serahkan ke pemakai, lalu hapus berkasnya.`);
    } else {
      console.log(`Kunci (hanya tampil sekali, simpan sekarang): ${kunci}`);
    }
    return;
  }
  if (perintah === 'daftar') {
    const res = await query('SELECT id, name, key_prefix, allowed_ips, is_active, created_at, last_used_at, revoked_at FROM api_clients ORDER BY id');
    if (!res.rows.length) console.log('Belum ada klien.');
    for (const r of res.rows) {
      const status = r.revoked_at ? `dicabut ${wib(r.revoked_at)}` : (r.is_active ? 'aktif' : 'nonaktif');
      console.log(`${r.id} | ${r.name} | ${r.key_prefix}... | ${status} | IP ${r.allowed_ips || 'mana pun'} | dibuat ${wib(r.created_at)} | terakhir dipakai ${wib(r.last_used_at)}`);
    }
    return;
  }
  if (perintah === 'cabut') {
    const id = Number(argumen[0]);
    if (!Number.isInteger(id) || id < 1) throw new Error('cabut butuh id klien, lihat perintah daftar');
    const res = await query(
      'UPDATE api_clients SET is_active = false, revoked_at = COALESCE(revoked_at, now()) WHERE id = $1 RETURNING id, name',
      [id]
    );
    if (!res.rows.length) throw new Error(`Klien id ${id} tidak ada`);
    console.log(`Kunci klien ${res.rows[0].id} ("${res.rows[0].name}") dicabut. Berlaku mulai permintaan berikutnya.`);
    return;
  }
  if (perintah === 'ips') {
    const id = Number(argumen[0]);
    if (!Number.isInteger(id) || id < 1 || argumen[1] === undefined) throw new Error('ips butuh id klien dan daftar IP (dipisah koma) atau kata kosong');
    const ips = rapikanDaftarIp(argumen[1]);
    const res = await query('UPDATE api_clients SET allowed_ips = $2 WHERE id = $1 RETURNING id, name', [id, ips]);
    if (!res.rows.length) throw new Error(`Klien id ${id} tidak ada`);
    console.log(`Klien ${res.rows[0].id} ("${res.rows[0].name}") sekarang hanya diterima dari IP: ${ips || 'mana pun'}`);
    return;
  }
  throw new Error('Perintah: buat "<nama>" [--ips=...] [--ke-berkas=...] | daftar | cabut <id> | ips <id> <ip,ip|kosong>');
};

jalankan()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(`Gagal: ${err.message}`);
    await pool.end().catch(() => {});
    process.exit(1);
  });
