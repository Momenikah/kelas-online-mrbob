# Penilaian Personal Report

Form sertifikat kategori Speaking dan Holiday memakai acuan `Penilaian Speaking Terbaru.docx`. Nilai Fluency, Pronunciation, Vocabulary, Grammar, dan Understanding berada pada skala 1–9 dengan kelipatan 0,5.

| Nilai | CEFR | Level |
| --- | --- | --- |
| 1–2,5 | A1 | Beginner |
| 3–3,5 | A2 | Elementary |
| 4–5 | B1 | Intermediate |
| 5,5–6,5 | B2 | Upper Intermediate |
| 7–8 | C1 | Advanced |
| 8,5–9 | C2 | Proficient |

Deskripsi masing-masing aspek diambil dari tabel dokumen. Misalnya, Fluency 3 menghasilkan A2, Elementary, dan “Can speak in simple sentences about familiar topics”. Field `speaking_score` tetap dipakai untuk Fluency agar kompatibel dengan penyimpanan sebelumnya.

Browser dan server memakai pemetaan yang sama di `public/js/speaking-assessment.js`. Server memvalidasi angka dan menghitung ulang level serta deskripsi, sehingga perubahan field otomatis melalui permintaan HTTP tidak mengubah hasil penilaian. Hasil disimpan dalam `certificates.details` sebagai JSONB dengan `assessment_version: speaking-1-9-v1`, `assessments`, `scores`, dan `notes`.

CEFR keseluruhan, Before, dan After tetap diisi tutor. Dokumen tidak memberikan rumus untuk menggabungkan CEFR lima aspek. Report lama tanpa versi penilaian tetap ditampilkan dengan skala dan catatan lamanya. Membuka editor menampilkan pemberitahuan untuk meninjau kembali nilai; menyimpan edit menggunakan acuan 1–9 terbaru.

Tutor hanya dapat menerbitkan report untuk pasangan member/program yang ada di jadwal mengajarnya. Pemeriksaan dilakukan dalam perintah INSERT yang sama. Preview, edit, dan hapus juga dibatasi sesuai jadwal tutor. Admin menggunakan akses pengelolaan sertifikat yang sudah tersedia.

## Menjalankan pengujian

Pengujian ini dijalankan dengan Node.js 22.23.3. Versi jsdom yang dikunci memerlukan Node.js `^22.22.2`, `^24.15.0`, atau `>=26.0.0`; gunakan salah satu versi tersebut untuk menjalankan tes DOM.

```sh
npm ci
npm test
```

Pengujian membutuhkan izin membuka port localhost sementara. Dependensi pengujian `jsdom` menjalankan HTML dan JavaScript form tanpa mengambil skrip atau resource internet. `@electric-sql/pglite` menjalankan PostgreSQL tertanam di memori untuk tes route sertifikat; tidak memerlukan `.env` atau server database dan tidak mengubah data produksi.

Tes report mencakup:

- Semua nilai kelipatan 0,5 dan batas level; deskripsi tepat untuk contoh Fluency 3.
- Input kosong, di luar rentang, angka tidak valid, dan deskripsi yang dimanipulasi.
- Form tutor/admin: edit, perubahan nilai, preview, validasi, pergantian kategori, dan reset.
- Pemilihan program yang benar untuk member dengan beberapa program.
- Route HTTP sebenarnya, middleware peran, SQL PostgreSQL, JSONB, dan render halaman member/cetak.
- Penerbitan dan pembaruan oleh tutor/admin, serta penolakan akses member/tutor lain.
- Kompatibilitas tampilan report lama dan field nilai IELTS/TOEFL/Grammar.

Pada verifikasi lokal 16 Oktober 2026, `npm test` menyelesaikan 109 tes dengan 0 kegagalan. Tes route sertifikat memakai identitas sesi fixture; panggilan sinkronisasi eksternal diganti pencatat lokal. Ini tidak menguji login lengkap maupun layanan spreadsheet eksternal.

Suite lama `test/e2e/integrasi-journey.test.js` memerlukan PostgreSQL terpisah dan dilewati oleh `npm test` biasa. Jalankan `npm run test:e2e` hanya setelah menyediakan database uji yang sesuai. Pemeriksaan visual browser, tata letak PDF, serta verifikasi di server produksi belum dilakukan dalam pengujian lokal ini.
