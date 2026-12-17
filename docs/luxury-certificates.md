# Sertifikat Luxury

- Admin: `/admin/luxury-certificates` (menu **Sertifikat Luxury**).
- Pilih member Luxury aktif, isi judul, unggah satu PDF/JPG/PNG maksimal 10 MB.
- Member: `/member/luxury-certificates`; menu hanya tampil untuk Luxury.
- Setiap download memeriksa login, peran, status Luxury aktif, kepemilikan, dan status sertifikat.
- Admin dapat mengunduh, mencabut akses, atau mengaktifkan kembali sertifikat. Untuk mengganti file, cabut sertifikat lama lalu unggah yang baru.
- Pencabutan menghentikan download berikutnya; file yang sudah diunduh tetap berada pada penerima.

## Penyimpanan dan deployment

File disimpan di `storage/luxury-certificates` di luar `public`, dengan nama acak dan mode 0600.
Lokasi dapat ditentukan lewat `LUXURY_CERTIFICATE_DIR` (gunakan direktori privat, jangan di bawah `public` atau nginx static root).
Sertakan direktori ini bersama database dalam backup dan pertahankan saat mengganti release.
Tabel `luxury_certificates` dan indeks dibuat secara idempoten oleh `ensureLuxuryCertificateTable` pada akses pertama.
Deployment dapat memanggil helper tersebut lebih dahulu; tidak perlu menjalankan migrasi/seeding seluruh aplikasi.
Tidak ada perubahan pada sertifikat otomatis/personal report yang sudah ada.

## Verifikasi

`node --test test/routes/luxuryCertificates.test.js` menjalankan HTTP Express, multer, middleware otorisasi,
EJS, penyimpanan file sementara, dan SQL PostgreSQL via PGlite. Tes mencakup upload, download byte-for-byte,
peran/pemilik/status Luxury, pencabutan/pemulihan, validasi ukuran/format, CSRF, escaping,
pembersihan file saat database gagal, serta penanganan file hilang dan ID tidak valid.

`npm test` menjalankan suite regresi lokal. Suite integrasi yang membutuhkan database eksternal memiliki
konfigurasi tersendiri. Pengujian lokal tidak menjamin ketersediaan jaringan atau layanan produksi di masa depan.

## Deployment terverifikasi — 22 Oktober 2026

- VPS: `192.129.140.33`, aplikasi PM2 `demokomrbob`, Node.js 20.20.2.
- 132 tes lokal lulus; 8 tes alur upload/download juga lulus di VPS dengan PostgreSQL dan tabel sementara.
- Tabel sementara hilang setelah koneksi ditutup; tidak ada sertifikat uji pada tabel produksi.
- Login publik HTTP 200, halaman Luxury tanpa sesi diarahkan ke login, proses PM2 online.
- Backup kode/database dan hasil verifikasi: `/var/www/demokomrbob/backups/luxury-certificates-20261022T091441Z`.
- Direktori file produksi: `/var/www/demokomrbob/current/storage/luxury-certificates`. Pertahankan saat deployment berikutnya.
