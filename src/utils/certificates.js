const speakingAssessment = require('../../public/js/speaking-assessment');

const ensureCertificateDetailsColumn = async (query) => {
  await query(`ALTER TABLE certificates ADD COLUMN IF NOT EXISTS details JSONB DEFAULT '{}'::jsonb`);
};

const certificateCategoryAllowsPersonalReport = (category = '') => {
  const value = String(category).toLowerCase();
  return value.includes('speaking') || value.includes('holiday');
};

const PERSONAL_REPORT_REQUIRED_FIELDS = [
  ['speaking_score', 'Fluency score'],
  ['pronunciation_score', 'Pronunciation score'],
  ['vocabulary_score', 'Vocabulary score'],
  ['grammar_score', 'Grammar score'],
  ['understanding_score', 'Understanding score'],
  ['cefr_score', 'CEFR'],
  ['before', 'Before'],
  ['after', 'After'],
];

const missingRequiredPersonalReportFields = (body = {}) => {
  if (!certificateCategoryAllowsPersonalReport(body.category)) return [];
  return PERSONAL_REPORT_REQUIRED_FIELDS
    .filter(([key]) => String(body[key] || '').trim() === '')
    .map(([, label]) => label);
};

const invalidPersonalReportScores = (body = {}) => {
  if (!certificateCategoryAllowsPersonalReport(body.category)) return [];
  return speakingAssessment.keys
    .filter((key) => speakingAssessment.parseScore(body[`${key}_score`]) === null)
    .map((key) => speakingAssessment.labels[key]);
};

const normalizeCertificateDetails = (body = {}) => {
  const category = String(body.category || '').trim();
  const details = {
    category,
    member_email: String(body.member_email || '').trim(),
    tutor_name: String(body.tutor_name || '').trim(),
    period_label: String(body.period_label || '').trim(),
    program_label: String(body.program_label || '').trim(),
    grade: String(body.grade || '').trim(),
    scores: {},
    notes: {},
    improvement: {},
  };

  // Personal Report descriptions are replaced with authoritative rubric text below.
  ['speaking', 'vocabulary', 'grammar', 'pronunciation', 'understanding'].forEach((key) => {
    const v = body[`${key}_note`];
    if (v !== undefined && String(v).trim() !== '') details.notes[key] = String(v).trim();
  });

  [
    'speaking_score',
    'pronunciation_score',
    'vocabulary_score',
    'grammar_score',
    'understanding_score',
    'cefr_score',
    'listening_score',
    'structure_score',
    'reading_score',
    'writing_score',
    'total_score',
  ].forEach((key) => {
    if (body[key] !== undefined && String(body[key]).trim() !== '') details.scores[key] = String(body[key]).trim();
  });

  if (certificateCategoryAllowsPersonalReport(category)) {
    if (invalidPersonalReportScores(body).length) {
      throw new RangeError('Nilai Personal Report harus 1–9 dengan kelipatan 0,5.');
    }
    details.assessment_version = speakingAssessment.version;
    details.assessments = {};
    speakingAssessment.keys.forEach((key) => {
      const assessment = speakingAssessment.assess(key, body[`${key}_score`]);
      details.assessments[key] = assessment;
      details.scores[`${key}_score`] = String(assessment.score);
      details.notes[key] = assessment.description;
    });
    details.improvement.before = String(body.before || '').trim();
    details.improvement.after = String(body.after || '').trim();
  }

  return details;
};

module.exports = {
  ensureCertificateDetailsColumn,
  normalizeCertificateDetails,
  certificateCategoryAllowsPersonalReport,
  missingRequiredPersonalReportFields,
  invalidPersonalReportScores,
};
