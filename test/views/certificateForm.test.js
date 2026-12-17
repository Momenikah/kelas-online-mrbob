// Exercise the real rendered form and its scripts with DOM events and FormData.
// External scripts/network are not loaded; only application-owned form scripts run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const { JSDOM } = require('jsdom');
const rubric = require('../../public/js/speaking-assessment');
const { normalizeCertificateDetails } = require('../../src/utils/certificates');

const details = normalizeCertificateDetails({
  category: 'Speaking & Career Class', cefr_score: 'A2', grade: 'B',
  before: 'Before', after: 'After', period_label: 'October 2026', tutor_name: 'Tutor',
  member_email: 'member@example.test', ...Object.fromEntries(rubric.keys.map(k => [k + '_score', 3])),
});
const certificates = [
  { id: 10, member_id: 2, program_id: 4, member_name: 'Member <Test>', program_name: 'Program Two', details },
  { id: 11, member_id: 2, program_id: 3, member_name: 'Member <Test>', program_name: 'Program One', details: {
    ...details, category: 'IELTS Class', scores: { speaking_score: '7.5', listening_score: '8', reading_score: '7', writing_score: '6.5', total_score: '7.5' },
  } },
  { id: 12, member_id: 2, program_id: 3, member_name: 'Member <Test>', program_name: 'Program One', details: {
    category: 'Speaking & Career Class', scores: { speaking_score: '4' }, notes: { speaking: 'Old note' },
  } },
];

async function setup(role) {
  const html = await ejs.renderFile(path.resolve(`src/views/${role}/certificate.ejs`), {
    title: 'Test', user: { id: 1, name: 'Tutor', role }, stats: { total: 3, active: 3 }, filters: {},
    certificates, members: [3, 4].map(id => ({ id: 2, name: 'Member <Test>', email: 'member@example.test', program_id: id, program_name: `Program ${id}`, attended: 10 })),
    programs: [{ id: 3, name: 'Program One' }, { id: 4, name: 'Program Two' }],
    periods: [{ label: 'October 2026' }], tutors: [], tutorOptions: [], periodOptions: [], formatDate: () => '16/10/2026',
  });
  const dom = new JSDOM(html, { url: 'http://localhost', runScripts: 'outside-only' });
  const w = dom.window;
  w.toggleModal = () => {};
  for (const file of ['speaking-assessment.js', 'personal-report-form.js']) w.eval(fs.readFileSync(path.resolve('public/js', file), 'utf8'));
  for (const script of w.document.querySelectorAll('script:not([src])')) w.eval(script.textContent);
  const form = w.document.getElementById(role === 'tutor' ? 'certForm' : 'adminCertForm');
  const edit = id => w[role === 'tutor' ? 'editCert' : 'editAdminCert'](id);
  const fresh = () => w[role === 'tutor' ? 'newCert' : 'newAdminCert']();
  const field = name => [...form.querySelectorAll(`[name="${name}"]`)].find(el => !el.disabled);
  const input = (name, value) => { const el = field(name); el.value = value; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  return { dom, w, form, edit, fresh, field, input };
}

for (const role of ['tutor', 'admin']) {
  test(`${role}: editing, autofill, validation and serializing the actual form`, async () => {
    const { dom, w, form, edit, field, input } = await setup(role);
    try {
      edit(10);
      assert.ok(form.checkValidity());
      assert.equal(field('speaking_note').value, 'Can speak in simple sentences about familiar topics');
      for (const [score, expected] of [['1', 'Beginner'], ['3.5', 'Elementary'], ['5', 'Intermediate'], ['6.5', 'Upper Intermediate'], ['8', 'Advanced'], ['9', 'Proficient']]) {
        input('speaking_score', score);
        assert.ok(form.querySelector('[data-level="speaking"]').value.endsWith(expected));
        if (role === 'tutor') assert.ok(w.document.querySelector('[data-preview-level="speaking"]').textContent.endsWith(expected));
      }
      for (const invalid of ['0', '10', '3.7', '']) {
        input('speaking_score', invalid);
        assert.equal(field('speaking_score').checkValidity(), false);
        assert.equal(field('speaking_note').value, '');
        if (role === 'tutor') assert.equal(w.document.getElementById('previewScoreCheck').classList.contains('is-ready'), false);
      }
      input('speaking_score', '3');
      const body = Object.fromEntries(new w.FormData(form));
      assert.equal(body.program_id, '4');
      assert.equal(body.speaking_score, '3');
      assert.equal(new w.FormData(form).getAll('speaking_score').length, 1);
      assert.equal(normalizeCertificateDetails(body).assessments.speaking.level, 'Elementary');
      if (role === 'tutor') {
        assert.equal(w.document.getElementById('previewMember').textContent, 'Member <Test>');
        assert.equal(w.document.getElementById('certMemberSelect').selectedOptions[0].dataset.program, '4');
      }
    } finally { dom.window.close(); }
  });

  test(`${role}: category changes and reopening forms never leak stale scores`, async () => {
    const { dom, w, form, edit, fresh, field, input } = await setup(role);
    try {
      edit(10); input('speaking_score', '3.7');
      edit(11);
      assert.equal(field('speaking_score').value, '7.5');
      assert.ok(form.checkValidity(), 'hidden Personal Report inputs must not block IELTS');
      const body = new w.FormData(form);
      assert.deepEqual(body.getAll('speaking_score'), ['7.5']);
      assert.equal(body.has('speaking_note'), false);
      edit(10);
      assert.equal(field('speaking_score').value, '3');
      assert.ok(form.checkValidity());
      edit(12);
      assert.equal(form.querySelector('[data-legacy-report]').hidden, false);
      assert.equal(field('speaking_note').value, 'Communicates effectively with moderate fluency');
      fresh();
      assert.equal(field('speaking_score').value, '');
      assert.equal(field('speaking_note').value, '');
      assert.equal(form.querySelector('[data-level="speaking"]').value, '');
      assert.equal(form.querySelector('[data-legacy-report]').hidden, true);
      assert.equal(form.action, `http://localhost/${role}/certificate`);
      assert.equal(new w.FormData(form).get('program_id'), '');
    } finally { dom.window.close(); }
  });
}
