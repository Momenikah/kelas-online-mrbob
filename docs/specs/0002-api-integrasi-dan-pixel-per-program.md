# 0002 · API integrasi untuk server lain, dan pixel Meta per program

**Status**: Assumed
**Date**: 2026-10-08
**Authorized by**: kelasonline.mrbob, during /develop

## Owed decision
1. Bagaimana aplikasi KPI ads leader membaca data pendaftaran dan pembayaran aplikasi ini, dengan pola yang sama seperti `sertifikat-clone` (spec 0007 di sana).
2. Bagaimana event Meta dipisah: paket Adult ke pixel Mas Khabib, paket Kids ke pixel Mbak Fadhila, masing masing dengan kuncinya sendiri (pola spec 0006 di `sertifikat-clone`).

## Assumption built on

### A. API integrasi v1
1. **Sama dengan sertifikat-clone.** Empat alamat `GET` di `/api/integrasi/v1`: `ping`, `registrations`, `approved-transfers`, `deleted-registrations`. Kunci per klien lewat `Authorization: Bearer <kunci>` atau `X-API-Key`, disimpan sebagai hash SHA-256 dan 12 huruf awal. Daftar IP per kunci (opsional). Batas 120 permintaan per menit per kunci, 30 kunci salah per menit per IP. Setiap permintaan dicatat di `api_access_log` tanpa kunci dan tanpa isi data. Kursor `(waktu, id)`, `limit` 1 sampai 500 bawaan 200, baris yang berubah kurang dari 5 detik lalu ditahan. Kunci dikelola lewat perintah `node scripts/api-client.js`.
2. **Tanpa pemisahan data per orang.** API sertifikat-clone mengembalikan semua pendaftaran ke satu pemakai (aplikasi KPI ads), jadi API ini juga. Pemisahan per orang hanya ada di pixel Meta (bagian B).
3. **Isi pendaftaran.** Semua kolom `member_registrations`, nama dibuat camelCase (`registration_code` jadi `registrationCode`), dibaca dari skema database saat proses mulai, jadi kolom baru ikut keluar tanpa mengubah kode. Ditambah `changedAt` dan `payments`.
4. **Pembayaran.** Aplikasi ini tidak punya tabel pembayaran terpisah. `payments` sebuah pendaftaran berisi pembayaran awal (kolom `transfer_proof`, `status`, `confirmed_at` di `member_registrations`) ditambah semua perpanjangan dari `renewal_requests` milik member yang sama. Perpanjangan ditempel ke pendaftaran terbaru member itu.
5. **Pembayaran yang diterima.** Pembayaran awal dianggap diterima saat member mengirim bukti transfer (`status = 'confirmed'`, waktu `confirmed_at`), karena aplikasi ini tidak punya langkah Terima oleh admin untuk pembayaran awal. Perpanjangan diterima saat admin menyetujui (`status = 'approved'`, waktu `processed_at`).
6. **Perubahan.** `member_registrations.updated_at` (baru, `timestamptz`) diisi trigger di setiap `UPDATE`, jadi semua jalan ubah (admin, konfirmasi transfer, loyalty) tertangkap tanpa menyentuh tiap query. `changedAt` = terbesar di antara `updated_at` pendaftaran dan `updated_at` perpanjangan member itu.
7. **Penghapusan.** Pendaftaran hilang lewat hapus user (cascade). Trigger `AFTER DELETE` di `member_registrations` menulis tanda di `registration_deletions`, jadi cascade ikut tercatat.

### B. Pixel Meta per program
1. **Pemetaan.** `program_type = 'kids'` ke pixel `795811645813656` (Mbak Fadhila). Selain itu ke pixel `437257375443216` (Mas Khabib). Bisa ditimpa `META_PIXEL_ID_ADULT` dan `META_PIXEL_ID_KIDS`.
2. **Kunci per pixel.** `META_CAPI_TOKEN_ADULT` dan `META_CAPI_TOKEN_KIDS`. Kunci kosong memakai `META_CAPI_TOKEN`.
3. **Event.** PageView ke kedua pixel. CompleteRegistration (daftar) dan Purchase (kirim bukti transfer) hanya ke pixel program pendaftar, dari browser (`trackSingle`) dan dari server (Conversions API) dengan `event_id` yang sama.
4. **Saklar.** Semua event Meta, browser dan server, hanya hidup bila `META_CAPI_ENABLED=true`. Hanya `.env` produksi yang mengisinya. Salinan lokal pernah mengirim event sungguhan karena memegang kunci produksi.
5. **Event uji.** `META_TEST_EVENT_CODE_ADULT` dan `META_TEST_EVENT_CODE_KIDS` hanya untuk uji di Events Manager, kosong di produksi.

## Code area
- `src/middleware/integrasiAuth.js`, `src/controllers/integrasiController.js`, `src/routes/integrasi.js`
- `src/utils/integrasiKunci.js`, `src/utils/integrasiKursor.js`, `src/utils/integrasiData.js`, `src/utils/integrasiSchema.js`, `src/utils/rateLimiter.js`
- `scripts/api-client.js`, `docs/api/integrasi-v1.md`
- `src/utils/metaPixel.js`, `src/views/partials/head.ejs`, `src/controllers/authController.js`, `src/app.js`

## Requirements
- AC-1: Tanpa kunci sah, setiap alamat menjawab 401 tanpa data. Kunci dicabut ditolak mulai permintaan berikutnya.
- AC-2: Menyalin `/registrations` lewat `nextCursor` sampai `hasMore` false mengeluarkan setiap pendaftaran tepat sekali, dengan semua kolom dan `payments`.
- AC-3: Pendaftaran keluar lagi setelah kursor bila datanya berubah, buktinya dikirim, atau perpanjangannya berubah.
- AC-4: `/approved-transfers` berisi setiap pembayaran awal yang `confirmed` dan setiap perpanjangan `approved`, urut waktu diterima.
- AC-5: Hapus user menulis tanda, pendaftarannya keluar di `/deleted-registrations` dan hilang dari dua daftar lain.
- AC-6: Parameter salah dijawab 400 `invalid_parameter`. Batas laju dijawab 429 dengan `Retry-After`. IP di luar daftar dijawab 403.
- AC-7: Event Meta pendaftar Kids sampai di pixel Kids dengan kunci Kids, pendaftar Adult di pixel Adult dengan kunci Adult. PageView ke keduanya.
- AC-8: Tanpa `META_CAPI_ENABLED=true` tidak ada event Meta dari browser maupun server.

## Ratify
Keputusan ini dicatat /develop, belum dibahas. Jalankan `/architect api integrasi` untuk meratifikasi.
