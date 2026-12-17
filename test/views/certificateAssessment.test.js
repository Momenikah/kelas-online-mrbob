const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');
const { normalizeCertificateDetails } = require('../../src/utils/certificates');

const details = normalizeCertificateDetails({
  category: 'Speaking & Career Class', speaking_score: 3, pronunciation_score: 8.5,
  vocabulary_score: 5.5, grammar_score: 4, understanding_score: 7,
  cefr_score: 'A2', before: 'Before', after: 'After', tutor_name: 'Tutor Test',
});
const locals = {
  title: 'Certificate', user: { name: 'Member Test', role: 'tutor' },
  stats: { total: 1, active: 1 }, filters: {}, members: [], programs: [], periods: [],
  tutors: [], tutorOptions: [], periodOptions: [], formatDate: () => '16/10/2026', autoPrint: false, backHref: '/tutor/certificate',
};
const cert = { id: 1, member_id: 2, program_id: 3, member_name: 'Member Test', program_name: 'Speaking', issued_date: '2026-10-16', certificate_number: 'TEST', details };
const render = (name, extra = {}) => ejs.renderFile(path.resolve('src/views', name + '.ejs'), { ...locals, cert, certificates: [cert], ...extra });

test('tutor and admin render all score inputs with 1–9 and half steps and readonly derived fields', async () => {
  for (const role of ['tutor', 'admin']) {
    const html = await render(role + '/certificate');
    for (const key of ['speaking', 'pronunciation', 'vocabulary', 'grammar', 'understanding']) {
      assert.match(html, new RegExp(`min="1" max="9" step="0.5" name="${key}_score"`));
      assert.match(html, new RegExp(`data-level="${key}"[^>]*readonly`));
      assert.match(html, new RegExp(`name="${key}_note"[^>]*readonly`));
    }
    assert.ok(!html.includes('(1-5)'));
    assert.ok(html.includes('/js/speaking-assessment.js'));
    for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
  }
});

test('print and member views display the persisted new levels, CEFR, descriptions, and /9 scores', async () => {
  for (const view of ['member/certificate-print', 'member/certificate']) {
    const html = await render(view);
    assert.ok(html.includes('A2 · Elementary'));
    assert.ok(html.includes('C2 · Proficient'));
    assert.ok(html.includes('3 / 9'));
    assert.ok(html.includes('Can speak in simple sentences about familiar topics'));
    assert.ok(html.includes('Fluency'));
  }
});

test('viewing a legacy report preserves its old scale, result labels, and tutor notes', async () => {
  const oldCert = { ...cert, details: { category: 'Speaking & Career Class', scores: { speaking_score: '3' }, notes: { speaking: 'Original tutor note' } } };
  const html = await render('member/certificate-print', { cert: oldCert });
  assert.ok(html.includes('Good'));
  assert.ok(html.includes('Original tutor note'));
  assert.ok(!html.includes(' / 9'));
  assert.ok(!html.includes('Elementary'));
});
