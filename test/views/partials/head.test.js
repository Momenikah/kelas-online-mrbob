// The Meta Pixel snippet every page renders from partials/head.ejs (spec 0002 part B). The snippet is rendered with
// EJS and then executed in a sandbox, so the tests see the fbq calls a browser would make. covers: AC-7, AC-8
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ejs = require('ejs');
const { runPixelScript } = require('../../helpers/pixel');

const HEAD = path.join(__dirname, '../../../src/views/partials/head.ejs');
const PIXEL = { adult: '437257375443216', kids: '795811645813656' };
const render = (locals) => ejs.renderFile(HEAD, { title: 'Uji', ...locals });

describe('partials/head.ejs pixel snippet', () => {
  test('AC-8 renders no pixel at all when the pixel list is empty', async () => {
    const html = await render({ metaPixelIds: [], pixelEvents: [{ pixelId: PIXEL.adult, eventName: 'Purchase', eventId: 'e' }] });
    assert.ok(!html.includes('fbq('));
    assert.ok(!html.includes('facebook'));
  });

  test('renders no pixel on pages that never received the pixel locals', async () => {
    const html = await render({});
    assert.ok(!html.includes('fbq('));
  });

  test('AC-7 starts both pixels, sends PageView to both, and loads fbevents.js once', async () => {
    const html = await render({ metaPixelIds: [PIXEL.adult, PIXEL.kids], pixelEvents: [] });
    const { calls, loaded } = runPixelScript(html);
    assert.deepEqual(calls, [['init', PIXEL.adult], ['init', PIXEL.kids], ['track', 'PageView']]);
    assert.deepEqual(loaded, ['https://connect.facebook.net/en_US/fbevents.js']);
  });

  test('AC-7 has a no script PageView image for each pixel', async () => {
    const html = await render({ metaPixelIds: [PIXEL.adult, PIXEL.kids], pixelEvents: [] });
    const noscript = html.slice(html.indexOf('<noscript>'), html.indexOf('</noscript>'));
    assert.ok(noscript.includes(`facebook.com/tr?id=${PIXEL.adult}&ev=PageView`));
    assert.ok(noscript.includes(`facebook.com/tr?id=${PIXEL.kids}&ev=PageView`));
  });

  test('AC-7 sends a queued registration event only to its own pixel, with the shared event id', async () => {
    const html = await render({
      metaPixelIds: [PIXEL.adult, PIXEL.kids],
      pixelEvents: [{ pixelId: PIXEL.kids, eventName: 'CompleteRegistration', eventId: 'f3b0c1d2-uji', params: { value: 980000, currency: 'IDR', content_name: 'VIP' } }],
    });
    const { calls } = runPixelScript(html);
    assert.deepEqual(calls.slice(3), [
      ['trackSingle', PIXEL.kids, 'CompleteRegistration', { value: 980000, currency: 'IDR', content_name: 'VIP' }, { eventID: 'f3b0c1d2-uji' }],
    ]);
  });

  test('event details cannot close the script tag, and still arrive unchanged', async () => {
    const hostile = '</script><script>alert(1)</script>';
    const html = await render({
      metaPixelIds: [PIXEL.adult],
      pixelEvents: [{ pixelId: PIXEL.adult, eventName: 'Purchase', eventId: 'e1', params: { content_name: hostile } }],
    });
    assert.equal(html.split('</script>').length - 1, 1);
    const { calls } = runPixelScript(html);
    assert.equal(calls[2][3].content_name, hostile);
  });
});
