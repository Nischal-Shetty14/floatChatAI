const e164Pattern = /^\+[1-9]\d{7,14}$/;

export function normalizeIndianMobile(value) {
  const raw = String(value || '').trim();
  const digits = raw.replace(/[\s().-]/g, '');
  let normalized = '';
  if (/^[6-9]\d{9}$/.test(digits)) normalized = `+91${digits}`;
  else if (/^\+91[6-9]\d{9}$/.test(digits)) normalized = digits;
  else if (/^91[6-9]\d{9}$/.test(digits)) normalized = `+${digits}`;
  return e164Pattern.test(normalized) ? normalized : null;
}
