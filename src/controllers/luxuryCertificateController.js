const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const multer = require('multer');
const { query } = require('../config/database');
const { storageDirectory, maxFileSize, ensureLuxuryCertificateTable, fileType } = require('../utils/luxuryCertificates');

const adminUrl = '/admin/luxury-certificates';
let schemaReady;
const ensureSchema = () => {
  if (!schemaReady) schemaReady = ensureLuxuryCertificateTable(query).catch(err => { schemaReady = null; throw err; });
  return schemaReady;
};
const validId = value => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647;
const fail = (req, res, message) => { req.flash('error', message); return res.redirect(adminUrl); };
const notFound = (req, res) => res.status(404).render('error', {
  title: 'Sertifikat Tidak Ditemukan', message: 'Sertifikat tidak tersedia atau aksesnya telah dicabut.', user: req.session.user,
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxFileSize, files: 1, fields: 2, parts: 4, fieldSize: 2000 },
  fileFilter: (req, file, cb) => cb(/\.(pdf|jpe?g|png)$/i.test(file.originalname) ? null : new Error('Format sertifikat harus PDF, JPG, atau PNG.'), true),
}).single('certificate');

exports.uploadMiddleware = (req, res, next) => upload(req, res, err => {
  if (!err) return next();
  return fail(req, res, err.code === 'LIMIT_FILE_SIZE'
    ? 'Ukuran sertifikat maksimal 10 MB.'
    : 'Upload gagal. Pilih satu file PDF, JPG, atau PNG maksimal 10 MB.');
});

exports.adminIndex = async (req, res, next) => {
  try {
    await ensureSchema();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 180) : '';
    const page = Math.min(100000, Math.max(1, parseInt(req.query.page, 10) || 1));
    const [members, certificates] = await Promise.all([
      query(`SELECT id, name, email FROM users WHERE role = 'member' AND is_active = true AND is_luxury = true ORDER BY name, id`),
      query(`SELECT c.*, u.name AS member_name, u.email AS member_email, u.is_luxury, u.is_active AS member_active
        FROM luxury_certificates c JOIN users u ON u.id = c.member_id
        WHERE ($1 = '' OR c.title ILIKE $2 OR u.name ILIKE $2 OR u.email ILIKE $2)
        ORDER BY c.created_at DESC, c.id DESC LIMIT 51 OFFSET $3`, [search, `%${search}%`, (page - 1) * 50]),
    ]);
    res.set('Cache-Control', 'private, no-store');
    return res.render('admin/luxury-certificates', {
      title: 'Sertifikat Luxury', user: req.session.user, members: members.rows,
      certificates: certificates.rows.slice(0, 50), search, page, hasNext: certificates.rows.length > 50,
    });
  } catch (err) { next(err); }
};

exports.create = async (req, res, next) => {
  let savedPath;
  try {
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    if (!validId(req.body.member_id) || !title || title.length > 180) {
      return fail(req, res, 'Pilih member Luxury dan isi judul sertifikat (maksimal 180 karakter).');
    }
    if (!req.file) return fail(req, res, 'Pilih file sertifikat terlebih dahulu.');
    const type = fileType(req.file.buffer, req.file.originalname);
    if (!type) return fail(req, res, 'Isi file tidak sesuai format PDF, JPG, atau PNG.');
    await ensureSchema();
    const member = await query(`SELECT id FROM users WHERE id = $1 AND role = 'member' AND is_active = true AND is_luxury = true`, [req.body.member_id]);
    if (!member.rows.length) return fail(req, res, 'Penerima harus member Luxury yang masih aktif.');
    await fs.mkdir(storageDirectory, { recursive: true, mode: 0o700 });
    const storedName = randomUUID() + type.extension;
    savedPath = path.join(storageDirectory, storedName);
    await fs.writeFile(savedPath, req.file.buffer, { flag: 'wx', mode: 0o600 });
    const originalName = path.basename(req.file.originalname).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 255);
    // Check eligibility again at insertion, in case access changed during upload.
    const inserted = await query(`INSERT INTO luxury_certificates
      (member_id, title, stored_name, original_name, mime_type, file_size, uploaded_by)
      SELECT id, $2, $3, $4, $5, $6, $7 FROM users
      WHERE id = $1 AND role = 'member' AND is_active = true AND is_luxury = true RETURNING id`,
    [req.body.member_id, title, storedName, originalName, type.mime, req.file.size, req.session.user.id]);
    if (!inserted.rows.length) {
      await fs.unlink(savedPath); savedPath = null;
      return fail(req, res, 'Status penerima berubah. Pilih member Luxury yang masih aktif.');
    }
    savedPath = null;
    req.flash('success', 'Sertifikat berhasil diunggah dan tersedia di akun member penerima.');
    return res.redirect(adminUrl);
  } catch (err) {
    if (savedPath) await fs.unlink(savedPath).catch(() => {});
    next(err);
  }
};

exports.setStatus = async (req, res, next) => {
  try {
    if (!validId(req.params.id) || !['true', 'false'].includes(req.body.is_active)) return notFound(req, res);
    await ensureSchema();
    const active = req.body.is_active === 'true';
    const result = await query(`UPDATE luxury_certificates c SET is_active = $2 WHERE c.id = $1
      AND ($2 = false OR EXISTS (SELECT 1 FROM users u WHERE u.id = c.member_id
        AND u.role = 'member' AND u.is_luxury = true AND u.is_active = true)) RETURNING c.id`, [req.params.id, active]);
    if (!result.rows.length) return fail(req, res, 'Sertifikat tidak ditemukan atau penerima sudah tidak aktif sebagai member Luxury.');
    req.flash('success', active ? 'Sertifikat diaktifkan kembali.' : 'Akses download sertifikat telah dicabut.');
    return res.redirect(adminUrl);
  } catch (err) { next(err); }
};

exports.memberIndex = async (req, res, next) => {
  try {
    await ensureSchema();
    const result = await query(`SELECT id, title, mime_type, file_size, created_at FROM luxury_certificates
      WHERE member_id = $1 AND is_active = true ORDER BY created_at DESC, id DESC`, [req.session.user.id]);
    res.set('Cache-Control', 'private, no-store');
    return res.render('member/luxury-certificates', { title: 'Sertifikat Luxury', user: req.session.user, certificates: result.rows });
  } catch (err) { next(err); }
};

const download = admin => async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return notFound(req, res);
    await ensureSchema();
    const result = await query(`SELECT c.* FROM luxury_certificates c
      JOIN users u ON u.id = c.member_id WHERE c.id = $1
      ${admin ? '' : "AND c.member_id = $2 AND c.is_active = true AND u.is_luxury = true AND u.is_active = true AND u.role = 'member'"}`,
    admin ? [req.params.id] : [req.params.id, req.session.user.id]);
    const certificate = result.rows[0];
    if (!certificate || !/^[a-f0-9-]{36}\.(pdf|jpg|png)$/.test(certificate.stored_name)) return notFound(req, res);
    const filename = path.join(storageDirectory, certificate.stored_name);
    const safeTitle = certificate.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 100) || 'Sertifikat Luxury';
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': certificate.mime_type });
    return res.download(filename, safeTitle + path.extname(certificate.stored_name), { dotfiles: 'deny' }, err => {
      if (!err) return;
      if (res.headersSent) return next(err);
      res.removeHeader('Content-Disposition');
      res.removeHeader('Content-Type');
      if (err.code === 'ENOENT' || err.status === 404) return notFound(req, res);
      next(err);
    });
  } catch (err) { next(err); }
};
exports.adminDownload = download(true);
exports.memberDownload = download(false);
