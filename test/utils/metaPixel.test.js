// Meta Pixel and Conversions API split per program (spec 0002 part B): Adult goes to Mas Khabib's pixel, Kids to
// Mbak Fadhila's. covers: AC-7 (routing), AC-8 (master switch). Meta itself is never called: fetch is mocked.
const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const metaPixel = require('../../src/utils/metaPixel');

const PIXEL = { adult: '437257375443216', kids: '795811645813656' };
const TOKEN = { adult: 'uji-kunci-adult', kids: 'uji-kunci-kids' };
const ENV_KEYS = [
  'META_CAPI_ENABLED', 'META_PIXEL_ID', 'META_PIXEL_ID_ADULT', 'META_PIXEL_ID_KIDS', 'META_CAPI_TOKEN',
  'META_CAPI_TOKEN_ADULT', 'META_CAPI_TOKEN_KIDS', 'META_TEST_EVENT_CODE', 'META_TEST_EVENT_CODE_ADULT',
  'META_TEST_EVENT_CODE_KIDS',
];
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

let saved;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  ENV_KEYS.forEach((k) => delete process.env[k]);
});
afterEach(() => {
  ENV_KEYS.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])));
});

const nyalakan = () => {
  process.env.META_CAPI_ENABLED = 'true';
  process.env.META_CAPI_TOKEN_ADULT = TOKEN.adult;
  process.env.META_CAPI_TOKEN_KIDS = TOKEN.kids;
};

// Replaces fetch for one test and records each call. Answers like Meta does on success unless told otherwise.
const pasangFetch = (t, jawaban = { status: 200, body: { events_received: 1, fbtrace_id: 'uji' } }) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: new URL(url), init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(jawaban.body), { status: jawaban.status, headers: { 'Content-Type': 'application/json' } });
  });
  t.mock.method(console, 'log', () => {});
  return calls;
};

const kirim = (programType, extra = {}) => metaPixel.sendServerEvent({
  programType, eventName: 'CompleteRegistration', eventId: 'evt-1', eventSourceUrl: 'https://app.kelasonlinemrbob.com/register',
  userData: { em: ['x'] }, customData: { value: 980000, currency: 'IDR' }, ...extra,
});

describe('which program an event belongs to', () => {
  test('AC-7 only kids, in any case and spacing, counts as Kids', () => {
    for (const v of ['kids', 'KIDS', ' Kids ']) assert.equal(metaPixel.programOf(v), 'kids', v);
  });

  test('AC-7 adult, empty, and unknown program types count as Adult', () => {
    for (const v of ['adult', 'Adult', '', null, undefined, 'teen']) assert.equal(metaPixel.programOf(v), 'adult', String(v));
  });

  test('AC-7 without settings Adult uses Mas Khabib\'s pixel and Kids uses Mbak Fadhila\'s', () => {
    assert.equal(metaPixel.pixelFor('adult'), PIXEL.adult);
    assert.equal(metaPixel.pixelFor('kids'), PIXEL.kids);
  });

  test('the Adult pixel comes from META_PIXEL_ID_ADULT, then the old META_PIXEL_ID, never touching Kids', () => {
    process.env.META_PIXEL_ID = '111';
    assert.deepEqual(metaPixel.pixelMap(), { adult: '111', kids: PIXEL.kids });
    process.env.META_PIXEL_ID_ADULT = '222';
    process.env.META_PIXEL_ID_KIDS = '333';
    assert.deepEqual(metaPixel.pixelMap(), { adult: '222', kids: '333' });
  });
});

describe('browser pixel list', () => {
  test('AC-8 is empty unless META_CAPI_ENABLED is exactly true', () => {
    for (const v of [undefined, '', 'false', '1', 'yes']) {
      if (v === undefined) delete process.env.META_CAPI_ENABLED; else process.env.META_CAPI_ENABLED = v;
      assert.deepEqual(metaPixel.browserPixelIds(), [], String(v));
    }
  });

  test('AC-7 holds both pixels when on, so PageView reaches both', () => {
    process.env.META_CAPI_ENABLED = 'TRUE';
    assert.deepEqual(metaPixel.browserPixelIds(), [PIXEL.adult, PIXEL.kids]);
  });

  test('lists a pixel once when both programs share it', () => {
    process.env.META_CAPI_ENABLED = 'true';
    process.env.META_PIXEL_ID_KIDS = PIXEL.adult;
    assert.deepEqual(metaPixel.browserPixelIds(), [PIXEL.adult]);
  });
});

describe('queueBrowserEvent', () => {
  test('AC-8 leaves the session alone while switched off', () => {
    const req = { session: {} };
    metaPixel.queueBrowserEvent(req, { programType: 'kids', eventName: 'Purchase', eventId: 'e' });
    assert.equal(req.session.pixelEvents, undefined);
  });

  test('AC-7 queues the event for the registrant\'s program pixel only', () => {
    nyalakan();
    const req = { session: {} };
    metaPixel.queueBrowserEvent(req, { programType: 'kids', eventName: 'Purchase', eventId: 'e1', params: { value: 1 } });
    metaPixel.queueBrowserEvent(req, { programType: 'adult', eventName: 'Purchase', eventId: 'e2' });
    assert.deepEqual(req.session.pixelEvents, [
      { eventName: 'Purchase', eventId: 'e1', params: { value: 1 }, pixelId: PIXEL.kids },
      { eventName: 'Purchase', eventId: 'e2', pixelId: PIXEL.adult },
    ]);
  });

  test('does nothing without a session', () => {
    nyalakan();
    assert.doesNotThrow(() => metaPixel.queueBrowserEvent({}, { programType: 'adult', eventName: 'Purchase' }));
  });
});

describe('sendServerEvent', () => {
  test('AC-8 sends nothing while switched off, even with keys set', async (t) => {
    process.env.META_CAPI_TOKEN_ADULT = TOKEN.adult;
    const calls = pasangFetch(t);
    assert.deepEqual(await kirim('adult'), { skipped: true, reason: 'kiriman dimatikan' });
    assert.equal(calls.length, 0);
  });

  test('skips a program whose key is missing and says which one', async (t) => {
    process.env.META_CAPI_ENABLED = 'true';
    process.env.META_CAPI_TOKEN_ADULT = TOKEN.adult;
    const calls = pasangFetch(t);
    const hasil = await kirim('kids');
    assert.equal(hasil.skipped, true);
    assert.match(hasil.reason, /kids/);
    assert.equal(calls.length, 0);
  });

  test('AC-7 sends an Adult event to the Adult pixel with the Adult key', async (t) => {
    nyalakan();
    const calls = pasangFetch(t);
    const hasil = await kirim('adult');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url.origin + calls[0].url.pathname, `https://graph.facebook.com/v19.0/${PIXEL.adult}/events`);
    assert.equal(calls[0].url.searchParams.get('access_token'), TOKEN.adult);
    assert.deepEqual(hasil, { ok: true, pixel: PIXEL.adult, eventsReceived: 1, body: { events_received: 1, fbtrace_id: 'uji' } });
  });

  test('AC-7 sends a Kids event to the Kids pixel with the Kids key, never the Adult key', async (t) => {
    nyalakan();
    const calls = pasangFetch(t);
    await kirim('kids');
    assert.equal(calls[0].url.pathname, `/v19.0/${PIXEL.kids}/events`);
    assert.equal(calls[0].url.searchParams.get('access_token'), TOKEN.kids);
  });

  test('puts the event in the shape Meta expects, without a test code in production', async (t) => {
    nyalakan();
    const calls = pasangFetch(t);
    await kirim('adult');
    const { body } = calls[0];
    assert.equal(body.test_event_code, undefined);
    assert.equal(body.data.length, 1);
    const [ev] = body.data;
    assert.equal(ev.event_name, 'CompleteRegistration');
    assert.equal(ev.event_id, 'evt-1');
    assert.equal(ev.action_source, 'website');
    assert.equal(ev.event_source_url, 'https://app.kelasonlinemrbob.com/register');
    assert.ok(Number.isInteger(ev.event_time) && Math.abs(ev.event_time - Date.now() / 1000) < 5);
    assert.deepEqual(ev.user_data, { em: ['x'] });
    assert.deepEqual(ev.custom_data, { value: 980000, currency: 'IDR' });
  });

  test('falls back to META_CAPI_TOKEN when a program has no key of its own', async (t) => {
    process.env.META_CAPI_ENABLED = 'true';
    process.env.META_CAPI_TOKEN = 'kunci-lama';
    const calls = pasangFetch(t);
    await kirim('kids');
    assert.equal(calls[0].url.searchParams.get('access_token'), 'kunci-lama');
    assert.equal(calls[0].url.pathname, `/v19.0/${PIXEL.kids}/events`);
  });

  test('attaches a test code only to the program it was set for', async (t) => {
    nyalakan();
    process.env.META_TEST_EVENT_CODE_KIDS = 'TEST00002';
    const calls = pasangFetch(t);
    await kirim('kids');
    await kirim('adult');
    assert.equal(calls[0].body.test_event_code, 'TEST00002');
    assert.equal(calls[1].body.test_event_code, undefined);
  });

  test('rejects with Meta\'s message and the program, without leaking the key', async (t) => {
    nyalakan();
    pasangFetch(t, { status: 400, body: { error: { message: 'Invalid parameter' } } });
    await assert.rejects(kirim('kids'), (err) => /pixel kids: Invalid parameter/.test(err.message) && !err.message.includes(TOKEN.kids));
  });

  test('logs one line naming program and pixel, never the key', async (t) => {
    nyalakan();
    pasangFetch(t);
    await kirim('kids');
    const lines = console.log.mock.calls.map((c) => c.arguments.join(' '));
    assert.deepEqual(lines, [`Meta CompleteRegistration -> pixel kids (${PIXEL.kids}) diterima=1`]);
  });
});

describe('describeConfig', () => {
  test('never prints a key value', () => {
    nyalakan();
    process.env.META_TEST_EVENT_CODE_ADULT = 'TEST00001';
    const { summary, warnings } = metaPixel.describeConfig();
    const teks = [summary, ...warnings].join('\n');
    assert.ok(!teks.includes(TOKEN.adult) && !teks.includes(TOKEN.kids));
    assert.match(summary, /adult=437257375443216 \(kunci sendiri\) \| kids=795811645813656 \(kunci sendiri\) \| kiriman=aktif \| uji=adult/);
  });

  test('warns when switched off, and when a program has no key while on', () => {
    assert.match(metaPixel.describeConfig().warnings.join('\n'), /META_CAPI_ENABLED bukan true/);
    process.env.META_CAPI_ENABLED = 'true';
    process.env.META_CAPI_TOKEN_ADULT = TOKEN.adult;
    assert.match(metaPixel.describeConfig().warnings.join('\n'), /pixel kids belum diatur/);
  });
});

describe('buildUserData', () => {
  const req = {
    ip: '::ffff:203.0.113.9',
    headers: { cookie: 'a=1; _fbp=fb.1.123.456; _fbc=fb.1.123.AbC%3D', 'user-agent': 'Mozilla/5.0 Uji' },
  };

  test('hashes contact details after normalising them the way Meta matches', () => {
    const ud = metaPixel.buildUserData(req, {
      email: ' Budi@Example.COM ', phone: '0812-3456-7890', name: ' Budi Santoso Putra ', city: 'Kota Bandung', externalId: 'REG-ABC',
    });
    assert.deepEqual(ud.em, [sha('budi@example.com')]);
    assert.deepEqual(ud.ph, [sha('6281234567890')]);
    assert.deepEqual(ud.fn, [sha('budi')]);
    assert.deepEqual(ud.ln, [sha('santoso putra')]);
    assert.deepEqual(ud.ct, [sha('kotabandung')]);
    assert.deepEqual(ud.country, [sha('id')]);
    assert.deepEqual(ud.external_id, [sha('reg-abc')]);
  });

  test('writes every Indonesian phone format as the same 62 number', () => {
    for (const phone of ['081234567890', '+62 812 3456 7890', '6281234567890', '81234567890', '0062812-3456-7890']) {
      assert.deepEqual(metaPixel.buildUserData({}, { phone }).ph, [sha('6281234567890')], phone);
    }
  });

  test('passes the browser cookies, visitor IP, and user agent through unhashed', () => {
    const ud = metaPixel.buildUserData(req, {});
    assert.equal(ud.fbp, 'fb.1.123.456');
    assert.equal(ud.fbc, 'fb.1.123.AbC=');
    assert.equal(ud.client_ip_address, '203.0.113.9');
    assert.equal(ud.client_user_agent, 'Mozilla/5.0 Uji');
  });

  test('leaves out what is missing and never carries raw personal data', () => {
    const ud = metaPixel.buildUserData({ headers: {} }, { email: 'siti@example.com', phone: '', name: 'Siti' });
    assert.deepEqual(Object.keys(ud).sort(), ['country', 'em', 'fn']);
    assert.ok(!JSON.stringify(ud).includes('siti'));
  });
});

describe('fullUrl', () => {
  test('uses the first forwarded protocol, the host, and the original address', () => {
    const req = { headers: { 'x-forwarded-proto': 'https, http' }, protocol: 'http', originalUrl: '/register?a=1', get: () => 'app.kelasonlinemrbob.com' };
    assert.equal(metaPixel.fullUrl(req), 'https://app.kelasonlinemrbob.com/register?a=1');
  });
});
