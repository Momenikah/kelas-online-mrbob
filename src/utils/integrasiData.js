// API integrasi (spec 0002): tiga daftar baca saja dan bentuk isiannya. Pola sama dengan sertifikat-clone.
//
// Aplikasi ini tidak punya tabel pembayaran terpisah: pembayaran awal ada di kolom member_registrations (bukti,
// status, confirmed_at), dan perpanjangan ada di renewal_requests. Keduanya keluar sebagai `payments`.
// Kolom pendaftaran dibaca dari skema database, bukan daftar tulis tangan, jadi kolom baru ikut keluar.
// Kolom TIMESTAMP tanpa zona di tabel lama ditulis dengan NOW() zona server, jadi dibaca balik dengan zona yang sama.
const { susunHalaman } = require('./integrasiKursor');
const { getPaymentTotal } = require('./registrationEmail');

const TUNDA = "interval '5 seconds'";
const TZ = "current_setting('TimeZone')";
const keUtc = (kolom) => `(${kolom} AT TIME ZONE ${TZ})`;
// Waktu UTC presisi mikrodetik sebagai teks, untuk kursor (tanpa pembulatan ke milidetik).
const kunciWaktu = (kolom) => `to_char(${kolom} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const keMilidetik = (kunci) => kunci.replace(/(\.\d{3})\d{3}Z$/, '$1Z');

const appUrl = () => String(process.env.APP_URL || 'https://app.kelasonlinemrbob.com').replace(/\/+$/, '');
const alamatBukti = (path) => (path ? `${appUrl()}${path}` : null);
const camel = (snake) => snake.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

let memoKolom = null;
const kolomPendaftaran = async (query) => {
  if (!memoKolom) {
    const res = await query(`
      SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'member_registrations'
      ORDER BY ordinal_position
    `);
    memoKolom = res.rows.map((r) => ({ field: r.column_name, attr: camel(r.column_name), tipe: r.data_type }));
  }
  return memoKolom;
};

const pilih = (kolom, alias) => kolom.map((k) => {
  if (k.tipe === 'timestamp without time zone') return `${keUtc(`${alias}."${k.field}"`)} AS "${k.attr}"`;
  if (k.tipe === 'date') return `to_char(${alias}."${k.field}", 'YYYY-MM-DD') AS "${k.attr}"`;
  return `${alias}."${k.field}" AS "${k.attr}"`;
}).join(', ');

const nilai = (tipe, v) => {
  if (v === null || v === undefined) return null;
  if (tipe.startsWith('timestamp')) return new Date(v).toISOString();
  if (tipe === 'numeric' || tipe === 'bigint' || tipe === 'double precision') return Number(v);
  return v;
};
const rapikan = (kolom, row) => Object.fromEntries(kolom.map((k) => [k.attr, nilai(k.tipe, row[k.attr])]));

// Pembayaran awal pendaftaran. Jumlah = harga paket + kode unik 3 digit, sama dengan total di email pendaftaran.
const pembayaranAwal = (reg) => ({
  paymentId: `registration:${reg.id}`,
  kind: 'registration',
  status: reg.status,
  amount: getPaymentTotal({ package_price: reg.packagePrice, phone_last_three: reg.phoneLastThree }),
  packagePrice: reg.packagePrice,
  uniqueCode: /^\d{3}$/.test(String(reg.phoneLastThree || '')) ? reg.phoneLastThree : null,
  referralDiscount: reg.referralDiscount || 0,
  transferProof: reg.transferProof,
  transferProofUrl: alamatBukti(reg.transferProof),
  approvedAt: reg.status === 'confirmed' ? reg.confirmedAt : null,
  createdAt: reg.createdAt,
});

const KOLOM_PERPANJANGAN = `rr.id, rr.member_id, rr.request_type, rr.program_id, p.name AS program_name, rr.selected_class,
  rr.package_name, rr.package_price, rr.transfer_proof, rr.status, rr.notes, rr.admin_notes,
  ${keUtc('rr.processed_at')} AS processed_at, ${keUtc('rr.created_at')} AS created_at, ${keUtc('rr.updated_at')} AS updated_at`;
// Nama program dari tabel programs: selected_class kosong untuk member yang dibuat admin tanpa formulir pendaftaran.
const DARI_PERPANJANGAN = 'renewal_requests rr LEFT JOIN programs p ON p.id = rr.program_id';

const iso = (v) => (v ? new Date(v).toISOString() : null);
const pembayaranPerpanjangan = (row) => ({
  paymentId: `renewal:${row.id}`,
  kind: 'renewal',
  renewalId: row.id,
  requestType: row.request_type,
  programId: row.program_id,
  programName: row.program_name,
  selectedClass: row.selected_class,
  packageName: row.package_name,
  status: row.status,
  amount: row.package_price === null ? null : Number(row.package_price),
  transferProof: row.transfer_proof,
  transferProofUrl: alamatBukti(row.transfer_proof),
  notes: row.notes,
  adminNotes: row.admin_notes,
  approvedAt: row.status === 'approved' ? iso(row.processed_at) : null,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

const ambilPendaftaran = async (query, syarat, params) => {
  const kolom = await kolomPendaftaran(query);
  const res = await query(`SELECT ${pilih(kolom, 'r')} FROM member_registrations r WHERE ${syarat}`, params);
  return res.rows.map((row) => rapikan(kolom, row));
};

// Pemilik pembayaran dari akun member. Perpanjangan member yang dibuat admin tanpa formulir pendaftaran tidak punya
// pendaftaran, jadi hanya dari sini server lain tahu siapa yang membayar.
const ambilMember = async (query, ids) => {
  if (!ids.length) return new Map();
  const res = await query('SELECT id, name, email, phone FROM users WHERE id = ANY($1::int[])', [ids]);
  return new Map(res.rows.map((u) => [u.id, { id: u.id, name: u.name, email: u.email, phone: u.phone }]));
};

// Pendaftaran terbaru tiap member: perpanjangan ditempel ke pendaftaran ini saja, supaya tidak keluar dua kali.
const terbaruPerMember = async (query, userIds) => {
  if (!userIds.length) return new Map();
  const res = await query(
    'SELECT user_id, max(id) AS id FROM member_registrations WHERE user_id = ANY($1::int[]) GROUP BY user_id',
    [userIds]
  );
  return new Map(res.rows.map((r) => [r.user_id, r.id]));
};

// GET /registrations. changedAt = perubahan terakhir pendaftaran atau perpanjangan member itu (bila pendaftaran ini
// yang terbaru milik member tersebut), dihitung saat dibaca.
const daftarPendaftaran = async (query, { limit, mulai, kursorMasuk }) => {
  const urut = await query(`
    SELECT x.id, ${kunciWaktu('x.changed_at')} AS kunci
      FROM (SELECT r.id, GREATEST(r.updated_at, COALESCE(rr.m, r.updated_at)) AS changed_at
              FROM member_registrations r
              LEFT JOIN (SELECT user_id, max(id) AS latest FROM member_registrations GROUP BY user_id) lt
                ON lt.user_id = r.user_id
              LEFT JOIN (SELECT member_id, max(${keUtc('updated_at')}) AS m FROM renewal_requests GROUP BY member_id) rr
                ON rr.member_id = r.user_id AND lt.latest = r.id) x
     WHERE (x.changed_at, x.id) > ($1::timestamptz, $2::bigint) AND x.changed_at <= now() - ${TUNDA}
     ORDER BY x.changed_at, x.id
     LIMIT $3
  `, [mulai.t, mulai.i, limit + 1]);
  const h = susunHalaman(urut.rows, limit, kursorMasuk, (b) => ({ t: b.kunci, i: b.id }));
  if (!h.baris.length) return { baris: [], hasMore: h.hasMore, nextCursor: h.nextCursor };

  const regs = await ambilPendaftaran(query, 'r.id = ANY($1::int[])', [h.baris.map((b) => b.id)]);
  const perId = new Map(regs.map((r) => [r.id, r]));
  const userIds = [...new Set(regs.map((r) => r.userId).filter(Boolean))];
  const terbaru = await terbaruPerMember(query, userIds);
  const perpanjangan = userIds.length ? (await query(
    `SELECT ${KOLOM_PERPANJANGAN} FROM ${DARI_PERPANJANGAN} WHERE rr.member_id = ANY($1::int[]) ORDER BY rr.id`,
    [userIds]
  )).rows : [];
  const perMember = new Map();
  for (const row of perpanjangan) {
    if (!perMember.has(row.member_id)) perMember.set(row.member_id, []);
    perMember.get(row.member_id).push(pembayaranPerpanjangan(row));
  }

  // Pendaftaran yang terhapus di antara dua kueri dilewati; ia muncul di daftar yang dihapus.
  const baris = h.baris.filter((b) => perId.has(b.id)).map((b) => {
    const r = perId.get(b.id);
    const milikTerbaru = terbaru.get(r.userId) === r.id;
    const payments = [pembayaranAwal(r), ...(milikTerbaru ? (perMember.get(r.userId) || []) : [])];
    return { ...r, changedAt: keMilidetik(b.kunci), payments };
  });
  return { baris, hasMore: h.hasMore, nextCursor: h.nextCursor };
};

// GET /approved-transfers. Pembayaran awal yang sudah dikonfirmasi member dan perpanjangan yang disetujui admin, urut
// waktu diterima. Kunci urut kedua = id x 2 (pendaftaran) atau id x 2 + 1 (perpanjangan), supaya urutannya total.
const daftarTransfer = async (query, { limit, mulai, kursorMasuk }) => {
  const rows = (await query(`
    SELECT x.jenis, x.ref_id, x.urut, ${kunciWaktu('x.approved_at')} AS kunci
      FROM (SELECT 'registration' AS jenis, r.id AS ref_id, r.id::bigint * 2 AS urut, ${keUtc('r.confirmed_at')} AS approved_at
              FROM member_registrations r
             WHERE r.status = 'confirmed' AND r.confirmed_at IS NOT NULL
            UNION ALL
            SELECT 'renewal', rr.id, rr.id::bigint * 2 + 1, ${keUtc('rr.processed_at')}
              FROM renewal_requests rr
             WHERE rr.status = 'approved' AND rr.processed_at IS NOT NULL) x
     WHERE (x.approved_at, x.urut) > ($1::timestamptz, $2::bigint) AND x.approved_at <= now() - ${TUNDA}
     ORDER BY x.approved_at, x.urut
     LIMIT $3
  `, [mulai.t, mulai.i, limit + 1])).rows;
  const h = susunHalaman(rows, limit, kursorMasuk, (b) => ({ t: b.kunci, i: Number(b.urut) }));
  if (!h.baris.length) return { baris: [], hasMore: h.hasMore, nextCursor: h.nextCursor };

  const regIds = h.baris.filter((b) => b.jenis === 'registration').map((b) => b.ref_id);
  const renewalIds = h.baris.filter((b) => b.jenis === 'renewal').map((b) => b.ref_id);
  const perpanjangan = renewalIds.length ? (await query(
    `SELECT ${KOLOM_PERPANJANGAN} FROM ${DARI_PERPANJANGAN} WHERE rr.id = ANY($1::int[])`, [renewalIds]
  )).rows : [];
  const perpanjanganPerId = new Map(perpanjangan.map((row) => [row.id, row]));
  const terbaru = await terbaruPerMember(query, [...new Set(perpanjangan.map((row) => row.member_id).filter(Boolean))]);
  const semuaRegId = [...new Set([...regIds, ...terbaru.values()])];
  const regs = semuaRegId.length ? await ambilPendaftaran(query, 'r.id = ANY($1::int[])', [semuaRegId]) : [];
  const regPerId = new Map(regs.map((r) => [r.id, r]));
  const members = await ambilMember(query, [...new Set([
    ...regIds.map((id) => regPerId.get(id)).filter(Boolean).map((r) => r.userId),
    ...perpanjangan.map((row) => row.member_id),
  ].filter(Boolean))]);

  const baris = h.baris.map((b) => {
    const approvedAt = keMilidetik(b.kunci);
    if (b.jenis === 'registration') {
      const r = regPerId.get(b.ref_id) || null;
      const p = r ? pembayaranAwal(r) : null;
      return {
        paymentId: `registration:${b.ref_id}`,
        kind: 'registration',
        approvedAt,
        registrationDbId: b.ref_id,
        registrationCode: r ? r.registrationCode : null,
        member: (r && members.get(r.userId)) || null,
        amount: p ? p.amount : null,
        transferProof: p ? p.transferProof : null,
        transferProofUrl: p ? p.transferProofUrl : null,
        notes: null,
        uploadedAt: r ? r.confirmedAt : null,
        registration: r,
      };
    }
    const row = perpanjanganPerId.get(b.ref_id);
    const p = row ? pembayaranPerpanjangan(row) : null;
    const regId = row ? terbaru.get(row.member_id) : null;
    const r = regId ? regPerId.get(regId) || null : null;
    return {
      paymentId: `renewal:${b.ref_id}`,
      kind: 'renewal',
      approvedAt,
      renewalId: b.ref_id,
      memberId: row ? row.member_id : null,
      registrationDbId: r ? r.id : null,
      registrationCode: r ? r.registrationCode : null,
      member: (row && members.get(row.member_id)) || null,
      programName: p ? p.programName : null,
      packageName: p ? p.packageName : null,
      amount: p ? p.amount : null,
      transferProof: p ? p.transferProof : null,
      transferProofUrl: p ? p.transferProofUrl : null,
      notes: p ? p.notes : null,
      uploadedAt: p ? p.createdAt : null,
      registration: r,
    };
  });
  return { baris, hasMore: h.hasMore, nextCursor: h.nextCursor };
};

// GET /deleted-registrations. id = member_registrations.id baris yang dihapus (kunci tetap di server lain).
const daftarHapus = async (query, { limit, mulai, kursorMasuk }) => {
  const rows = (await query(`
    SELECT d.id AS tanda_id, d.registration_db_id, d.registration_code, d.deleted_at, ${kunciWaktu('d.deleted_at')} AS kunci
      FROM registration_deletions d
     WHERE (d.deleted_at, d.id) > ($1::timestamptz, $2::bigint) AND d.deleted_at <= now() - ${TUNDA}
     ORDER BY d.deleted_at, d.id
     LIMIT $3
  `, [mulai.t, mulai.i, limit + 1])).rows;
  const h = susunHalaman(rows, limit, kursorMasuk, (b) => ({ t: b.kunci, i: Number(b.tanda_id) }));
  return {
    baris: h.baris.map((b) => ({ id: b.registration_db_id, registrationCode: b.registration_code, deletedAt: new Date(b.deleted_at).toISOString() })),
    hasMore: h.hasMore,
    nextCursor: h.nextCursor,
  };
};

const waktuServer = async (query) => new Date((await query('SELECT now() AS t')).rows[0].t).toISOString();

module.exports = { daftarPendaftaran, daftarTransfer, daftarHapus, waktuServer, kolomPendaftaran };
