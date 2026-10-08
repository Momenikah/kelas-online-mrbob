const express = require('express');
const router = express.Router();
const { integrasiAuth, galat } = require('../middleware/integrasiAuth');
const ctrl = require('../controllers/integrasiController');

// API untuk server lain (spec 0002): baca saja, setiap alamat butuh kunci klien. Dokumen: docs/api/integrasi-v1.md.
router.use(integrasiAuth);
router.get('/ping', ctrl.ping);
router.get('/registrations', ctrl.registrations);
router.get('/approved-transfers', ctrl.approvedTransfers);
router.get('/deleted-registrations', ctrl.deletedRegistrations);
// Alamat atau metode lain dijawab di sini dalam bentuk JSON, bukan halaman 404 aplikasi.
router.use((req, res) => galat(res, 404, 'not_found', 'Alamat ini tidak ada di API integrasi v1.'));

module.exports = router;
