// =============================================
// Meta Pixel + Conversions API, dipisah per program (spec 0002 bagian B, pola spec 0006 sertifikat-clone).
//   Adult -> pixel Mas Khabib, Kids -> pixel Mbak Fadhila. Masing masing memakai kuncinya sendiri.
// Dua jalur mengirim event yang sama, dengan event_id yang sama supaya Meta men-deduplikasi:
//   1. Browser Pixel (fbq) di partials/head.ejs.
//   2. Conversions API dari server (file ini).
//
// Konfigurasi (.env, TIDAK di-commit):
//   META_CAPI_ENABLED=true            saklar SEMUA event Meta (browser dan server). Hanya .env produksi yang
//                                     mengisinya: salinan lokal memegang kunci produksi dan pernah mengirim event
//                                     uji ke pixel sungguhan.
//   META_PIXEL_ID_ADULT / _KIDS       opsional, bawaan di bawah. META_PIXEL_ID lama tetap dibaca sebagai pixel Adult.
//   META_CAPI_TOKEN_ADULT / _KIDS     kunci per pixel. Kosong = memakai META_CAPI_TOKEN.
//   META_TEST_EVENT_CODE_ADULT / _KIDS  hanya untuk uji di Events Manager. Kosong di produksi.
// =============================================

const crypto = require('crypto');

const GRAPH_VERSION = 'v19.0';
const PIXEL_DEFAULTS = { adult: '437257375443216', kids: '795811645813656' };
const TOKEN_ENV = { adult: 'META_CAPI_TOKEN_ADULT', kids: 'META_CAPI_TOKEN_KIDS' };
const TEST_ENV = { adult: 'META_TEST_EVENT_CODE_ADULT', kids: 'META_TEST_EVENT_CODE_KIDS' };

const env = (name) => String(process.env[name] || '').trim();
const isEnabled = () => env('META_CAPI_ENABLED').toLowerCase() === 'true';

// program_type pendaftaran: 'kids' ke pixel Kids, selain itu (termasuk kosong) ke pixel Adult.
const programOf = (programType) => (String(programType || '').trim().toLowerCase() === 'kids' ? 'kids' : 'adult');
const pixelMap = () => ({
  adult: env('META_PIXEL_ID_ADULT') || env('META_PIXEL_ID') || PIXEL_DEFAULTS.adult,
  kids: env('META_PIXEL_ID_KIDS') || PIXEL_DEFAULTS.kids,
});
const pixelFor = (programType) => pixelMap()[programOf(programType)];
const tokenFor = (programType) => env(TOKEN_ENV[programOf(programType)]) || env('META_CAPI_TOKEN');
const testCodeFor = (programType) => env(TEST_ENV[programOf(programType)]) || env('META_TEST_EVENT_CODE');

// Pixel yang dipasang di browser. Kosong saat saklar mati, jadi halaman lokal tidak memuat pixel sama sekali.
const browserPixelIds = () => (isEnabled() ? [...new Set(Object.values(pixelMap()))] : []);

// Baris keadaan saat proses mulai. ID pixel bukan rahasia; nilai kunci tidak pernah ikut.
const describeConfig = () => {
  const pixels = pixelMap();
  const ada = (program) => (env(TOKEN_ENV[program]) ? 'sendiri' : (env('META_CAPI_TOKEN') ? 'utama' : 'belum'));
  const uji = Object.keys(TEST_ENV).filter((program) => testCodeFor(program));
  const warnings = [];
  if (!isEnabled()) warnings.push('META_CAPI_ENABLED bukan true: tidak ada event Meta dari browser maupun server');
  for (const program of Object.keys(pixels)) {
    if (isEnabled() && !tokenFor(program)) warnings.push(`kunci Meta untuk pixel ${program} belum diatur: event server ke pixel itu dilewati`);
  }
  if (isEnabled() && uji.length) warnings.push(`kode event uji aktif untuk ${uji.join(', ')}: event server masuk ke Test Events, bukan data iklan`);
  return {
    summary: `adult=${pixels.adult} (kunci ${ada('adult')}) | kids=${pixels.kids} (kunci ${ada('kids')}) | kiriman=${isEnabled() ? 'aktif' : 'mati'} | uji=${uji.join(',') || '-'}`,
    warnings,
  };
};

// SHA-256 (hex) dari nilai yang sudah dinormalkan; Meta mensyaratkan data pribadi di-hash.
const sha256 = (value) => crypto.createHash('sha256').update(String(value || '').trim().toLowerCase()).digest('hex');

// Meta mencocokkan HP dengan kode negara: selalu 62 di depan, tanpa nol depan.
const normalizePhone = (value) => {
  const digits = String(value || '').replace(/\D/g, '').replace(/^0+/, '');
  if (!digits) return '';
  return digits.startsWith('62') ? digits : `62${digits}`;
};
// Kota untuk Meta: huruf kecil tanpa spasi dan tanda baca.
const normalizePlace = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const splitName = (value) => {
  const parts = String(value || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] || '', lastName: parts.slice(1).join(' ') };
};

// Ambil cookie _fbp / _fbc yang ditanam browser Pixel untuk memperkuat pencocokan.
function readFbCookies(req) {
  const raw = (req && req.headers && req.headers.cookie) || '';
  const out = {};
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    if (k === '_fbp' || k === '_fbc') out[k] = decodeURIComponent(part.slice(idx + 1).trim());
  });
  return out;
}

// Di produksi nginx sudah menerjemahkan IP Cloudflare ke IP pengunjung dan Express membacanya lewat trust proxy.
function clientIp(req) {
  if (!req) return undefined;
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || '';
  return ip.replace(/^::ffff:/, '') || undefined;
}

// user_data untuk CAPI dari data pendaftar + sinyal dari request.
function buildUserData(req, { email, phone, name, city, externalId } = {}) {
  const ud = {};
  if (String(email || '').trim()) ud.em = [sha256(email)];
  const ph = normalizePhone(phone);
  if (ph) ud.ph = [sha256(ph)];
  const { firstName, lastName } = splitName(name);
  if (firstName) ud.fn = [sha256(firstName)];
  if (lastName) ud.ln = [sha256(lastName)];
  const ct = normalizePlace(city);
  if (ct) ud.ct = [sha256(ct)];
  ud.country = [sha256('id')];
  if (externalId) ud.external_id = [sha256(externalId)];
  const cookies = readFbCookies(req);
  if (cookies._fbp) ud.fbp = cookies._fbp;
  if (cookies._fbc) ud.fbc = cookies._fbc;
  const ip = clientIp(req);
  if (ip) ud.client_ip_address = ip;
  const ua = req && req.headers && req.headers['user-agent'];
  if (ua) ud.client_user_agent = ua;
  return ud;
}

// Titipkan event agar browser Pixel menembakkannya di halaman berikutnya (setelah redirect), hanya ke pixel program
// pendaftar. Dirender & dibersihkan di partials/head.ejs. event_id dibagi dengan CAPI.
function queueBrowserEvent(req, { programType, ...event }) {
  if (!isEnabled() || !req || !req.session) return;
  if (!Array.isArray(req.session.pixelEvents)) req.session.pixelEvents = [];
  req.session.pixelEvents.push({ ...event, pixelId: pixelFor(programType) });
}

// Kirim satu event lewat Conversions API ke pixel program pendaftar. Fire-and-forget: error hanya dicatat,
// tidak pernah menggagalkan alur pengguna.
async function sendServerEvent({
  programType, eventName, eventId, eventSourceUrl, actionSource = 'website',
  userData = {}, customData = {},
} = {}) {
  if (!isEnabled()) return { skipped: true, reason: 'kiriman dimatikan' };
  const pixel = pixelFor(programType);
  const token = tokenFor(programType);
  if (!pixel || !token) return { skipped: true, reason: `kunci Meta untuk pixel ${programOf(programType)} belum diatur` };
  const payload = {
    data: [{
      event_name: eventName,
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      action_source: actionSource,
      ...(eventSourceUrl ? { event_source_url: eventSourceUrl } : {}),
      user_data: userData,
      custom_data: customData,
    }],
  };
  const testCode = testCodeFor(programType);
  if (testCode) payload.test_event_code = testCode;

  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${pixel}/events?access_token=${encodeURIComponent(token)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = body && body.error ? body.error.message : `HTTP ${res.status}`;
      throw new Error(`pixel ${programOf(programType)}: ${msg}`);
    }
    // Satu baris per kiriman, tanpa data pribadi, supaya pemisahan Adult dan Kids terlihat di log.
    console.log(`Meta ${eventName} -> pixel ${programOf(programType)} (${pixel}) diterima=${body.events_received}${testCode ? ' [event uji]' : ''}`);
    return { ok: true, pixel, eventsReceived: body.events_received, body };
  } finally {
    clearTimeout(timer);
  }
}

function fullUrl(req) {
  try {
    const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0];
    return `${proto}://${req.get('host')}${req.originalUrl}`;
  } catch (_) {
    return undefined;
  }
}

module.exports = {
  isEnabled,
  programOf,
  pixelFor,
  pixelMap,
  browserPixelIds,
  describeConfig,
  buildUserData,
  queueBrowserEvent,
  sendServerEvent,
  fullUrl,
  newEventId: () => crypto.randomUUID(),
};
