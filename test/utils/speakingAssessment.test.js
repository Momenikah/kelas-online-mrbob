const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const rubric = require('../../public/js/speaking-assessment');
const { normalizeCertificateDetails, missingRequiredPersonalReportFields, invalidPersonalReportScores } = require('../../src/utils/certificates');

const reportBody = () => ({
  category: 'Speaking & Career Class', cefr_score: 'A2', before: 'Before', after: 'After',
  ...Object.fromEntries(rubric.keys.map((key) => [`${key}_score`, '3'])),
});

test('every half-point score matches the document CEFR and level for all five aspects', () => {
  const expected = [
    [1, 2.5, 'A1', 'Beginner'], [3, 3.5, 'A2', 'Elementary'],
    [4, 5, 'B1', 'Intermediate'], [5.5, 6.5, 'B2', 'Upper Intermediate'],
    [7, 8, 'C1', 'Advanced'], [8.5, 9, 'C2', 'Proficient'],
  ];
  for (const [min, max, cefr, level] of expected) {
    for (let score = min; score <= max; score += 0.5) {
      for (const key of rubric.keys) {
        const result = rubric.assess(key, String(score));
        assert.equal(result.score, score);
        assert.equal(result.cefr, cefr, `${key}: ${score}`);
        assert.equal(result.level, level);
        assert.ok(result.description);
      }
    }
  }
});

test('Fluency 3 uses the exact Elementary description requested', () => {
  assert.deepEqual(rubric.assess('speaking', 3), {
    score: 3, cefr: 'A2', level: 'Elementary',
    description: 'Can speak in simple sentences about familiar topics',
  });
  assert.equal(rubric.assess('pronunciation', 3).description, 'Pronounces familiar words with acceptable clarity');
  assert.equal(rubric.assess('grammar', 3).description, 'Uses common grammar with some accuracy');
  assert.equal(rubric.assess('vocabulary', 3).description, 'Uses common vocabulary for daily communication');
  assert.equal(rubric.assess('understanding', 3).description, 'Understands everyday English used in familiar situations');
});

test('invalid, missing, and non half-point scores do not receive a level', () => {
  for (const value of ['', ' ', null, undefined, true, [], ['3'], {}, NaN, Infinity, 'abc', 0, -1, 0.5, 9.5, 3.1, 3.75]) {
    assert.equal(rubric.assess('speaking', value), null, String(value));
  }
  assert.equal(rubric.assess('unknown', 3), null);
});

test('server derives versioned assessments and notes, ignoring submitted descriptions and levels', () => {
  for (const category of ['Speaking & Career Class', 'Holiday Class']) {
    const body = { ...reportBody(), category, speaking_note: 'Wrong description', speaking_level: 'Advanced' };
    assert.deepEqual(missingRequiredPersonalReportFields(body), []);
    const details = normalizeCertificateDetails(body);
    assert.equal(details.assessment_version, rubric.version);
    assert.equal(details.assessments.speaking.level, 'Elementary');
    assert.equal(details.notes.speaking, 'Can speak in simple sentences about familiar topics');
    assert.equal(details.scores.cefr_score, 'A2');
    assert.deepEqual(details.improvement, { before: 'Before', after: 'After' });
    const updated = normalizeCertificateDetails({ ...body, speaking_score: '8.5' });
    assert.equal(updated.assessments.speaking.level, 'Proficient');
    assert.equal(updated.notes.speaking, 'Speaks effortlessly with near-native fluency');
  }
});

test('invalid scores are rejected server-side while overall CEFR and improvement remain required', () => {
  assert.deepEqual(invalidPersonalReportScores({ ...reportBody(), speaking_score: '3.7' }), ['Fluency']);
  assert.throws(() => normalizeCertificateDetails({ ...reportBody(), grammar_score: '10' }), RangeError);
  assert.deepEqual(missingRequiredPersonalReportFields({ ...reportBody(), cefr_score: '', before: '', after: '' }), ['CEFR', 'Before', 'After']);
});

test('IELTS, TOEFL, and Grammar certificates keep their existing score behavior', () => {
  for (const category of ['IELTS Class', 'TOEFL Class', 'Grammar Class']) {
    const body = { category, speaking_score: '7.25', total_score: '650', speaking_note: 'Tutor note' };
    assert.deepEqual(invalidPersonalReportScores(body), []);
    assert.deepEqual(missingRequiredPersonalReportFields(body), []);
    const details = normalizeCertificateDetails(body);
    assert.equal(details.scores.speaking_score, '7.25');
    assert.equal(details.scores.total_score, '650');
    assert.equal(details.notes.speaking, 'Tutor note');
    assert.equal(details.assessment_version, undefined);
  }
});

test('browser auto-fill updates, clears stale descriptions, and recalculates loaded edit values', () => {
  const fields = {};
  const events = {};
  const formEvents = {};
  for (const key of rubric.keys) {
    fields[`[name="${key}_score"]`] = { value: '', setCustomValidity(message) { this.error = message; } };
    fields[`[name="${key}_note"]`] = { value: '' };
    fields[`[data-level="${key}"]`] = { value: '' };
  }
  const form = { querySelector: () => section, addEventListener: (name, fn) => { formEvents[name] = fn; } };
  const section = {
    closest: () => form, querySelector: (selector) => fields[selector],
    addEventListener: (name, fn) => { events[name] = fn; },
  };
  const context = vm.createContext({ window: {}, document: { querySelectorAll: () => [section] } });
  vm.runInContext(fs.readFileSync(require.resolve('../../public/js/speaking-assessment'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('../../public/js/personal-report-form'), 'utf8'), context);
  const score = fields['[name="speaking_score"]'];
  const note = fields['[name="speaking_note"]'];
  const level = fields['[data-level="speaking"]'];
  score.value = '3'; events.input();
  assert.equal(level.value, 'A2 · Elementary');
  assert.equal(note.value, 'Can speak in simple sentences about familiar topics');
  score.value = '9'; events.change();
  assert.equal(level.value, 'C2 · Proficient');
  score.value = ''; events.input();
  assert.equal(note.value, ''); assert.equal(level.value, '');
  score.value = '3.7'; events.input();
  assert.ok(score.error); assert.equal(note.value, '');
  score.value = '5.5'; context.window.updatePersonalReport(form);
  assert.equal(level.value, 'B2 · Upper Intermediate'); assert.equal(score.error, '');
  note.value = 'Tampered'; formEvents.submit();
  assert.equal(note.value, 'Speaks fluently and confidently on a wide range of topics');
});
