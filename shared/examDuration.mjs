function normalizeSubject(subject) {
  return (typeof subject === 'string' ? subject : '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/đ/giu, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getDefaultExamDurationMinutes(subject) {
  const normalized = normalizeSubject(subject);
  if (/(^|\s)(ngu van|van|literature)(\s|$)/u.test(normalized)) return 120;
  if (/(^|\s)(toan|math|mathematics)(\s|$)/u.test(normalized)) return 90;
  return 45;
}
