const path = require('path');

// Outside public/: certificates must only be served by authenticated routes.
const storageDirectory = path.resolve(process.env.LUXURY_CERTIFICATE_DIR || path.join(__dirname, '../../storage/luxury-certificates'));
const maxFileSize = 10 * 1024 * 1024;

async function ensureLuxuryCertificateTable(query) {
  await query(`CREATE TABLE IF NOT EXISTS luxury_certificates (
    id SERIAL PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(180) NOT NULL,
    stored_name VARCHAR(80) NOT NULL UNIQUE,
    original_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(40) NOT NULL,
    file_size INTEGER NOT NULL CHECK (file_size > 0 AND file_size <= 10485760),
    is_active BOOLEAN NOT NULL DEFAULT true,
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
  )`);
  await query(`CREATE INDEX IF NOT EXISTS luxury_certificates_member_idx
    ON luxury_certificates (member_id, is_active, created_at DESC)`);
}

function fileType(buffer, originalName) {
  const extension = path.extname(originalName).toLowerCase();
  if (extension === '.pdf' && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { extension: '.pdf', mime: 'application/pdf' };
  }
  if (['.jpg', '.jpeg'].includes(extension) && buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) {
    return { extension: '.jpg', mime: 'image/jpeg' };
  }
  if (extension === '.png' && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { extension: '.png', mime: 'image/png' };
  }
  return null;
}

module.exports = { storageDirectory, maxFileSize, ensureLuxuryCertificateTable, fileType };
