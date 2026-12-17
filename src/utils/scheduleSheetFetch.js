// Fetch the complete snapshot before reconciliation. A failed/partial response
// must never be mistaken for an empty master sheet.
const DEFAULT_TIMEOUT_MS = 45000;
const MAX_ATTEMPTS = 2;
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const REQUIRED_HEADERS = ['email', 'program', 'periode', 'jam_belajar', 'tutor', 'status_booked'];

function fetchTimeoutMs() {
  const value = Number(process.env.SCHEDULE_FETCH_TIMEOUT_MS);
  return Number.isFinite(value) && value >= 1000 && value <= 120000 ? value : DEFAULT_TIMEOUT_MS;
}

function normalizeRows(data) {
  if (data && data.ok === false) throw new Error('Google Sheet melaporkan kegagalan. Periksa izin dan deployment Apps Script.');
  const rows = Array.isArray(data) ? data : data && data.rows;
  if (!Array.isArray(rows)) throw new Error('Format respons Google Sheet tidak valid: daftar rows tidak ditemukan.');
  return rows.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Format baris Google Sheet tidak valid.');
    const normalized = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.trim().toLowerCase().replace(/\s+/g, '_'), value]));
    if (REQUIRED_HEADERS.some(key => !Object.prototype.hasOwnProperty.call(normalized, key))) {
      throw new Error('Kolom Google Sheet tidak lengkap. Periksa EMAIL, PROGRAM, PERIODE, JAM BELAJAR, TUTOR, dan STATUS BOOKED.');
    }
    return normalized;
  });
}

async function fetchSheetRows({
  url = process.env.SCHEDULE_SOURCE_URL,
  timeoutMs = fetchTimeoutMs(),
  fetchImpl = fetch,
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  if (!url) throw new Error('SCHEDULE_SOURCE_URL belum dikonfigurasi.');
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let retry = false;
    try {
      const res = await fetchImpl(url, { redirect: 'follow', signal: controller.signal });
      if (!res.ok) {
        retry = RETRYABLE_STATUS.has(res.status);
        // Release the connection without waiting for a possibly stalled error body.
        if (res.body) await res.body.cancel();
        throw new Error(`Sumber Google Sheet merespons HTTP ${res.status}.`);
      }
      let data;
      try {
        data = await res.json();
      } catch (err) {
        if (controller.signal.aborted || err.name === 'AbortError') throw err;
        if (!(err instanceof SyntaxError)) throw err;
        throw new Error('Respons Google Sheet bukan JSON yang valid. Periksa izin akses dan deployment Apps Script.');
      }
      return normalizeRows(data);
    } catch (err) {
      const timedOut = controller.signal.aborted || err.name === 'AbortError' || err.name === 'TimeoutError';
      const networkError = err instanceof TypeError || Boolean(err.cause && /^UND_ERR_|^E(CONN|AI_|NET|HOST|PIPE|TIMEDOUT)/.test(err.cause.code || ''));
      retry = retry || timedOut || networkError;
      if (attempt === MAX_ATTEMPTS || !retry) {
        if (timedOut) throw new Error(`Google Sheet belum merespons dalam ${Math.round(timeoutMs / 1000)} detik setelah ${attempt} percobaan. Jadwal tidak diubah; coba sync kembali.`);
        if (networkError) throw new Error(`Koneksi ke Google Sheet gagal setelah ${attempt} percobaan. Jadwal tidak diubah; coba sync kembali.`);
        throw err;
      }
    } finally {
      clearTimeout(timer);
    }
    await delay(1000 * attempt);
  }
}

module.exports = { fetchSheetRows, normalizeRows, fetchTimeoutMs };
