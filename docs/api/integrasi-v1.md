# API Integrasi Kelas Online Mr.BOB, versi 1

API baca saja untuk server lain yang perlu data pendaftaran Kelas Online dan pembayarannya. Dokumen ini untuk pembuat aplikasi yang memanggilnya. Bentuknya sama dengan API integrasi LKBI Mr.BOB (`lkbimrbob.com`), jadi kode pemanggil yang sudah ada bisa dipakai ulang dengan alamat, kunci, dan nama isian yang berbeda.

- Alamat dasar: `https://app.kelasonlinemrbob.com/api/integrasi/v1`
- Semua alamat memakai `GET` dan menjawab JSON.
- Semua alamat butuh kunci.
- Semua waktu ditulis UTC dalam format ISO 8601, contoh `2026-10-08T03:46:14.400Z`. WIB = UTC + 7 jam.
- Semua pendaftaran keluar, Adult maupun Kids. Kolom `programType` membedakannya (`adult` atau `kids`).

## 1. Kunci

Kunci diberikan oleh pengelola aplikasi Kelas Online. Bentuknya `kelas_` diikuti 43 huruf. Kunci LKBI (`mrbob_...`) tidak berlaku di sini. Kirim di salah satu header ini:

```
Authorization: Bearer kelas_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

```
X-API-Key: kelas_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Aturan memegang kunci:

- Satu kunci membuka data pribadi semua pendaftar (nama, email, nomor WhatsApp, kota, foto bukti transfer). Simpan seperti kata sandi database: di variabel lingkungan server, bukan di kode, bukan di aplikasi yang jalan di browser atau HP.
- Kunci tidak dibaca dari alamat (`?api_key=...` diabaikan), karena alamat tersimpan di log.
- Selalu pakai `https`.
- Kalau kunci bocor atau hilang, minta dicabut dan diganti. Kunci lama mati mulai permintaan berikutnya.
- Kunci bisa dikunci ke alamat IP server Anda. Kirim alamat IP itu ke pengelola supaya dipasang.

## 2. Cek sambungan

```
GET /ping
```

```json
{ "ok": true, "client": "KPI Ads", "serverTime": "2026-10-08T03:50:00.000Z" }
```

Pakai ini untuk menguji kunci tanpa menarik data.

## 3. Tiga daftar

| Alamat | Isi | Urutan |
|---|---|---|
| `GET /registrations` | Semua pendaftaran, lengkap dengan pembayarannya | `changedAt`, lalu `id` |
| `GET /approved-transfers` | Satu baris untuk setiap pembayaran yang diterima (lihat bagian 6) | `approvedAt` |
| `GET /deleted-registrations` | Pendaftaran yang dihapus admin | `deletedAt` |

Ketiganya memakai parameter dan bentuk jawaban yang sama.

### Parameter

| Parameter | Isi | Bawaan |
|---|---|---|
| `limit` | Jumlah baris per halaman, 1 sampai 500 | 200 |
| `cursor` | Nilai `nextCursor` dari jawaban sebelumnya | dari awal |
| `since` | Waktu ISO 8601. Hanya baris yang waktunya sesudah itu. Tanpa zona waktu dianggap UTC. Diabaikan bila `cursor` ada. | dari awal |

### Jawaban

```json
{
  "data": [ ... ],
  "nextCursor": "eyJ0IjoiMjAyNi0xMC0wOFQwMzo0NjoxNC40MDAxMjNaIiwiaSI6MzIxfQ",
  "hasMore": true,
  "serverTime": "2026-10-08T03:50:00.000Z"
}
```

- `data`: baris halaman ini.
- `hasMore`: `true` berarti masih ada halaman berikutnya sekarang juga.
- `nextCursor`: simpan nilai ini. Kirim sebagai `cursor` pada panggilan berikutnya. Bila halaman kosong, nilainya sama dengan kursor yang Anda kirim.
- `serverTime`: jam server, hanya sebagai keterangan.

## 4. Cara menyalin semua data lalu mengikuti perubahan

Pola yang sama untuk ketiga daftar:

1. Panggil tanpa `cursor`.
2. Simpan setiap baris ke database Anda dengan cara timpa bila sudah ada (upsert), memakai kunci di tabel bawah.
3. Simpan `nextCursor`.
4. Selama `hasMore` bernilai `true`, panggil lagi dengan `cursor` itu.
5. Setelah `hasMore` bernilai `false`, tunggu (misalnya 5 menit), lalu panggil lagi dengan `cursor` terakhir. Hanya baris baru atau yang berubah yang keluar.

| Daftar | Kunci untuk upsert |
|---|---|
| `/registrations` | `id` |
| `/approved-transfers` | `paymentId` |
| `/deleted-registrations` | hapus pendaftaran ber-`id` itu dari salinan Anda, berikut transfernya |

Hal yang perlu diketahui:

- **Pakai `id` angka sebagai kunci pendaftaran.** `registrationCode` (`REG-...`) juga unik, tetapi `id` yang dipakai di semua daftar, termasuk `/deleted-registrations`.
- **Baris yang sama bisa keluar lebih dari sekali.** Pendaftaran keluar lagi setiap kali datanya atau pembayarannya berubah: data diubah admin, bukti transfer dikirim, perpanjangan diajukan, disetujui, atau ditolak. Karena itu simpan dengan upsert.
- **Data baru muncul setelah 5 detik.** Baris yang berubah kurang dari 5 detik lalu ditahan sampai panggilan berikutnya, supaya tidak ada yang terlewat.
- **Perpanjangan yang disetujui lalu diubah statusnya** hilang dari `/approved-transfers` tanpa pemberitahuan di daftar itu. Perubahannya terlihat di `/registrations`: pendaftaran itu keluar lagi dengan status perpanjangan yang baru. Kalau ini penting untuk hitungan Anda, cocokkan dari `payments` di `/registrations`.
- **Penghapusan sebelum API ini dipasang** tidak tercatat di `/deleted-registrations`. Salinan pertama Anda hanya berisi pendaftaran yang masih ada, jadi tidak ada yang perlu dihapus.

Contoh Node.js:

```js
const BASE = 'https://app.kelasonlinemrbob.com/api/integrasi/v1';
const KUNCI = process.env.KELAS_ONLINE_API_KEY;

async function tarik(daftar, cursor, simpan) {
  for (;;) {
    const url = `${BASE}/${daftar}?limit=500${cursor ? `&cursor=${cursor}` : ''}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${KUNCI}` } });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, Number(res.headers.get('retry-after') || 10) * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`${daftar}: ${res.status} ${await res.text()}`);
    const body = await res.json();
    await simpan(body.data);            // upsert ke database Anda
    cursor = body.nextCursor;           // simpan juga kursor ini di database Anda
    if (!body.hasMore) return cursor;
  }
}
```

Contoh curl:

```
curl -H "Authorization: Bearer $KELAS_ONLINE_API_KEY" "https://app.kelasonlinemrbob.com/api/integrasi/v1/approved-transfers?limit=100"
```

## 5. Isi satu pendaftaran (`/registrations`)

Semua kolom data pendaftaran, ditambah `changedAt` dan `payments`. Isian dibaca langsung dari tabel pendaftaran, jadi kolom yang ditambahkan nanti ikut keluar dengan nama camelCase. Isian yang tidak diisi bernilai `null`.

| Isian | Jenis | Keterangan |
|---|---|---|
| `id` | angka | Kunci tetap pendaftaran |
| `registrationCode` | teks | Nomor pendaftaran, contoh `REG-MUYZV6YC-LZ38R` |
| `userId` | angka | Akun member di aplikasi ini |
| `name`, `email` | teks | |
| `phone` | teks | Nomor WhatsApp seperti diketik pendaftar, contoh `081299990000` |
| `city` | teks | Asal kota |
| `educationBackground`, `educationLevel`, `occupation` | teks | |
| `age` | angka | |
| `instagram` | teks | |
| `phoneLastThree` | teks | 3 angka terakhir HP, dipakai sebagai kode unik pembayaran |
| `programType` | teks | `adult` atau `kids` |
| `selectedClass` | teks | Program, contoh `SPEAK UP 1`, `SMART KIDS` |
| `packageGroup`, `packageName` | teks | Contoh `VIP`, `LUXURY CLASS`, `Private` |
| `packagePrice` | angka | Harga paket dalam rupiah, sesudah diskon referral bila ada, belum termasuk kode unik |
| `packageNote` | teks | |
| `duration`, `meetingCount` | teks | Contoh `2 MINGGU`, `10 pertemuan` |
| `studyTime` | teks | Contoh `19.00 WIB - 20.00 WIB` |
| `startDate` | teks | Tanggal mulai seperti tertulis di formulir, contoh `2 November 2026` |
| `preferredTutorId`, `preferredTutor` | angka, teks | Hanya paket Luxury |
| `friendName` | teks | Teman yang ikut mendaftar (paket grup), dipisah koma |
| `couponCode`, `referralCode` | teks | `referralCode` = isian kode referal atau nama pemberi rekomendasi |
| `referralDiscount` | angka | Diskon referral yang sudah dipotong dari `packagePrice`, rupiah |
| `transferProof` | teks | Jalur berkas bukti transfer pembayaran awal |
| `status` | teks | `pending_payment` (belum kirim bukti) atau `confirmed` (bukti transfer sudah dikirim) |
| `createdAt` | waktu | Waktu mendaftar |
| `confirmedAt` | waktu | Waktu bukti transfer dikirim |
| `updatedAt` | waktu | Perubahan terakhir baris pendaftaran |
| `changedAt` | waktu | Perubahan terakhir pendaftaran atau salah satu perpanjangannya. Daftar diurutkan menurut ini. |
| `payments` | daftar | Pembayaran pendaftaran ini, lihat di bawah. Selalu berisi pembayaran awal. |

Isi `payments`. Baris pertama selalu pembayaran awal. Perpanjangan member itu menyusul, dan hanya ditempel ke pendaftaran terbaru member tersebut, jadi satu perpanjangan tidak pernah terhitung dua kali.

Pembayaran awal (`kind` = `registration`):

| Isian | Jenis | Keterangan |
|---|---|---|
| `paymentId` | teks | `registration:<id>`, sama dengan `paymentId` di `/approved-transfers` |
| `kind` | teks | `registration` |
| `status` | teks | Sama dengan `status` pendaftaran |
| `amount` | angka | Total transfer, rupiah: `packagePrice` + kode unik. Sama dengan "Total Transfer" di email pendaftaran |
| `packagePrice` | angka | |
| `uniqueCode` | teks | Kode unik 3 angka, `null` bila tidak ada |
| `referralDiscount` | angka | |
| `transferProof`, `transferProofUrl` | teks | Jalur berkas dan alamat lengkap foto bukti |
| `approvedAt` | waktu | Waktu bukti transfer dikirim, `null` bila belum |
| `createdAt` | waktu | Waktu mendaftar |

Perpanjangan (`kind` = `renewal`):

| Isian | Jenis | Keterangan |
|---|---|---|
| `paymentId` | teks | `renewal:<renewalId>` |
| `kind` | teks | `renewal` |
| `renewalId` | angka | |
| `requestType` | teks | `renewal` |
| `programId`, `programName` | angka, teks | Program yang diperpanjang, contoh `SPEAK UP 1` |
| `selectedClass`, `packageName` | teks | Kelas dan paket seperti diisi member. `selectedClass` bisa kosong |
| `status` | teks | `pending`, `approved` (disetujui admin), `rejected`, `cancelled` |
| `amount` | angka | Harga perpanjangan, rupiah |
| `transferProof`, `transferProofUrl` | teks | |
| `notes`, `adminNotes` | teks | Catatan member dan catatan admin |
| `approvedAt` | waktu | Waktu disetujui admin, `null` bila belum atau tidak disetujui |
| `createdAt`, `updatedAt` | waktu | |

Contoh satu baris (dipotong):

```json
{
  "id": 321,
  "registrationCode": "REG-MUYZV6YC-LZ38R",
  "programType": "adult",
  "selectedClass": "WALKY TALKY",
  "packageName": "VIP",
  "packagePrice": 980000,
  "phoneLastThree": "321",
  "status": "confirmed",
  "createdAt": "2026-10-08T03:46:12.085Z",
  "confirmedAt": "2026-10-08T03:46:14.400Z",
  "changedAt": "2026-10-08T03:46:14.400Z",
  "payments": [
    {
      "paymentId": "registration:321",
      "kind": "registration",
      "status": "confirmed",
      "amount": 980321,
      "packagePrice": 980000,
      "uniqueCode": "321",
      "referralDiscount": 0,
      "transferProof": "/uploads/1791431174238-919948883.jpeg",
      "transferProofUrl": "https://app.kelasonlinemrbob.com/uploads/1791431174238-919948883.jpeg",
      "approvedAt": "2026-10-08T03:46:14.400Z",
      "createdAt": "2026-10-08T03:46:12.085Z"
    }
  ]
}
```

## 6. Isi satu baris `/approved-transfers`

Satu baris per pembayaran yang diterima:

- Pembayaran awal: saat member mengirim bukti transfer (`status` = `confirmed`). Aplikasi ini tidak punya langkah Terima oleh admin untuk pembayaran awal, jadi bukti terkirim dihitung diterima.
- Perpanjangan: saat admin menyetujui (`status` = `approved`).

Satu pendaftaran bisa punya lebih dari satu baris.

| Isian | Jenis | Keterangan |
|---|---|---|
| `paymentId` | teks | Kunci baris ini: `registration:<id>` atau `renewal:<renewalId>` |
| `kind` | teks | `registration` atau `renewal` |
| `approvedAt` | waktu | Waktu diterima |
| `registrationDbId` | angka | `id` pendaftarannya |
| `registrationCode` | teks | |
| `member` | objek | Akun yang membayar: `{ id, name, email, phone }`. Selalu terisi, juga saat `registration` bernilai `null` |
| `renewalId`, `memberId`, `programName`, `packageName` | angka, teks | Hanya perpanjangan |
| `amount` | angka | Rupiah. Pembayaran awal: total transfer termasuk kode unik. Perpanjangan: harga perpanjangan. |
| `transferProof`, `transferProofUrl` | teks | |
| `notes` | teks | Catatan member (perpanjangan), `null` untuk pembayaran awal |
| `uploadedAt` | waktu | Waktu bukti dikirim |
| `registration` | objek | Data pendaftaran lengkap (bagian 5) tanpa `changedAt` dan `payments`, dalam keadaan saat dibaca. Untuk perpanjangan: pendaftaran terbaru member itu, atau `null` bila akun member dibuat admin tanpa formulir pendaftaran. Perpanjangan seperti itu hanya muncul di daftar ini, tidak di `payments` pada `/registrations`: pakai `member` dan `programName` untuk tahu siapa yang membayar dan untuk program apa. |

## 7. Isi satu baris `/deleted-registrations`

```json
{ "id": 322, "registrationCode": "REG-MUYZVBF5-P51CS", "deletedAt": "2026-10-08T04:00:00.000Z" }
```

`id` adalah `id` pendaftaran yang dihapus. Pendaftaran terhapus bila admin menghapus akun member.

## 8. Galat dan batas

Bentuk galat:

```json
{ "error": { "code": "invalid_parameter", "message": "limit harus bilangan bulat 1 sampai 500.", "parameter": "limit" } }
```

| Status | `code` | Arti | Yang dilakukan |
|---|---|---|---|
| 400 | `invalid_parameter` | `limit`, `since`, atau `cursor` salah. `parameter` menyebut yang mana. | Perbaiki panggilan |
| 401 | `unauthorized` | Kunci tidak ada, salah, atau sudah dicabut | Periksa kunci |
| 403 | `forbidden_ip` | Kunci dipakai dari IP di luar daftar | Kabari pengelola |
| 404 | `not_found` | Alamat tidak ada | |
| 429 | `rate_limited` | Lebih dari 120 permintaan per menit untuk satu kunci, atau lebih dari 30 kunci salah per menit dari satu IP | Tunggu sejumlah detik di header `Retry-After` |
| 500 | `server_error` | Galat di server | Coba lagi nanti |

Setiap permintaan dicatat (kunci siapa, alamat mana, berapa baris, dari IP mana). Jawaban API tidak pernah disimpan di cache (`Cache-Control: no-store`).

## 9. Untuk pengelola: kelola kunci

Dijalankan di server aplikasi, dari folder aplikasi:

```
node scripts/api-client.js buat "KPI Ads" --ke-berkas=/root/kunci-kpi-ads.txt [--ips=203.0.113.10]
node scripts/api-client.js daftar
node scripts/api-client.js ips <id> <ip1,ip2 | kosong>
node scripts/api-client.js cabut <id>
```

`buat` menulis kunci ke berkas (izin 600) dan hanya menyimpan hash-nya di database. Serahkan kunci lewat jalur pribadi, lalu hapus berkasnya.

## 10. Riwayat

- 8 Oktober 2026: versi 1.
