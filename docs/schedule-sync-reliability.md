# Penanganan timeout Sync Jadwal

Perbaikan 20 Oktober 2026 mengganti batas pengambilan Sheet 15 detik dengan 45 detik per percobaan. Timeout mencakup koneksi, redirect, dan pembacaan JSON. Timeout, gangguan jaringan, HTTP 408/429 serta 500/502/503/504 dicoba ulang satu kali setelah jeda satu detik. HTTP permanen, JSON rusak, `ok: false`, dan struktur baris tidak valid langsung gagal tanpa rekonsiliasi jadwal.

`SCHEDULE_FETCH_TIMEOUT_MS` dapat mengatur waktu per percobaan antara 1.000–120.000 ms. Nilai kosong/tidak valid memakai 45.000 ms. `SCHEDULE_SYNC_INTERVAL_MINUTES=0` mematikan auto-sync; tombol manual tetap tersedia.

POST `/admin/schedule-sync` segera mengalihkan admin kembali ke halaman jadwal, sementara proses berjalan di server. Halaman memeriksa GET `/admin/schedule-sync/status` setiap tiga detik, menampilkan progres, lalu memuat ulang setelah selesai. Kedua endpoint memerlukan peran admin. Respons status tidak di-cache.

Sync manual dan otomatis berbagi satu pekerjaan aktif dalam satu proses aplikasi. Pekerjaan bukan antrean persisten; restart proses menghentikan pekerjaan aktif dan auto-sync berikutnya akan mencoba kembali. Deployment saat ini menggunakan satu proses PM2. Sebelum beralih ke beberapa worker, diperlukan koordinasi pekerjaan lintas proses.

Jadwal baru/perubahan disimpan dalam transaksi. Jika transaksi gagal, perubahan dibatalkan dan penghitung penambahan/perubahan direset. Respons kosong tidak membatalkan massal jadwal. Bila satu atau lebih baris gagal divalidasi, pembatalan jadwal yang hilang ditunda sampai snapshot valid tersedia. Informasi baris bermasalah tetap tercatat dalam riwayat sync.

Pengujian `npm test` mencakup timeout, respons tertunda, retry, validasi sumber, route HTTP, status progres, otorisasi admin, sync bersamaan, serta transaksi PostgreSQL melalui PGlite. Pada verifikasi lokal, 124 tes lulus. Suite end-to-end lama yang memerlukan server PostgreSQL terpisah tetap tidak dijalankan oleh perintah ini.
