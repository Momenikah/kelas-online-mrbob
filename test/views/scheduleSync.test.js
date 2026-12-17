const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const { JSDOM } = require('jsdom');

async function page(running) {
  const html = await ejs.renderFile(path.resolve('src/views/admin/schedule-import.ejs'), {
    title: 'Sync', user: { name: 'Admin', role: 'admin' }, sheetUrl: '#', stats: { total: 1, upcoming: 1, imports: 0 },
    syncConfigured: true, lastSync: null, syncStatus: { running }, result: null, previewRows: [], imports: [], schedules: [], periods: [], filters: {},
  });
  return new JSDOM(html, { url: 'https://app.example.test/admin/schedule-import', runScripts: 'outside-only' });
}

test('schedule page reflects in-flight jobs and status polling updates the controls', async () => {
  const dom = await page(false);
  const { window: w } = dom;
  const progress = w.document.getElementById('schedule-sync-progress');
  const button = w.document.getElementById('schedule-sync-button');
  const timers = [];
  w.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  w.clearTimeout = () => {};
  w.fetch = async () => ({ ok: true, redirected: false, json: async () => ({ running: true }) });
  assert.equal(progress.hidden, true); assert.equal(button.disabled, false);
  w.eval(fs.readFileSync(path.resolve('public/js/schedule-sync.js'), 'utf8'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(progress.hidden, false); assert.equal(button.disabled, true);
  assert.ok(timers.some(t => t.ms === 3000));
  dom.window.close();
});

test('running state renders immediately and unavailable status has a readable message', async () => {
  const dom = await page(true);
  const { window: w } = dom;
  const timers = [];
  w.setTimeout = (fn, ms) => { if (ms === 3000) timers.push(fn); return 1; };
  w.clearTimeout = () => {};
  w.fetch = async () => { throw new Error('offline'); };
  assert.equal(w.document.getElementById('schedule-sync-progress').hidden, false);
  assert.equal(w.document.getElementById('schedule-sync-button').disabled, true);
  w.eval(fs.readFileSync(path.resolve('public/js/schedule-sync.js'), 'utf8'));
  await new Promise(resolve => setImmediate(resolve));
  await timers.shift()(); await timers.shift()();
  assert.match(w.document.getElementById('schedule-sync-progress-title').textContent, /belum dapat diperiksa/);
  dom.window.close();
});
