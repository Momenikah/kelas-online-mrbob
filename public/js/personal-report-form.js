(function () {
  const rubric = window.SpeakingAssessment;
  window.updatePersonalReport = function (form) {
    if (!form) return;
    const section = form.querySelector('[data-personal-report]');
    if (!section) return;
    rubric.keys.forEach((key) => {
      const input = section.querySelector(`[name="${key}_score"]`);
      const assessment = rubric.assess(key, input.value);
      input.setCustomValidity(input.value && !assessment ? 'Isi nilai 1–9 dengan kelipatan 0,5.' : '');
      section.querySelector(`[data-level="${key}"]`).value = assessment ? `${assessment.cefr} · ${assessment.level}` : '';
      section.querySelector(`[name="${key}_note"]`).value = assessment ? assessment.description : '';
    });
  };
  document.querySelectorAll('[data-personal-report]').forEach((section) => {
    const form = section.closest('form');
    section.addEventListener('input', () => window.updatePersonalReport(form));
    section.addEventListener('change', () => window.updatePersonalReport(form));
    form.addEventListener('submit', () => window.updatePersonalReport(form));
    window.updatePersonalReport(form);
  });
})();
