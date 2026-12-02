(() => {
  'use strict';
  const defaultZone = 'Asia/Kolkata';
  function inZoneToEpoch(year, month, day, hour, minute, second, zone) {
    const desired = Date.UTC(year, month - 1, day, hour, minute, second);
    let guess = desired;
    const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone || defaultZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' });
    for (let i = 0; i < 3; i++) {
      const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
      const represented = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
      guess = desired - (represented - guess);
    }
    const check = Object.fromEntries(formatter.formatToParts(new Date(guess)).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
    if (check.year !== year || check.month !== month || check.day !== day || check.hour !== hour || check.minute !== minute) return null;
    return new Date(guess).toISOString();
  }
  function parse(text, zone = defaultZone) {
    const raw = String(text || '').replace(/\s+/g, ' ').trim().replace(/^(?:due\s*:\s*)/i, '');
    if (!raw) return null;
    const numericEpoch = raw.match(/^\d{10,13}$/);
    if (numericEpoch) return new Date(Number(raw) * (raw.length === 10 ? 1000 : 1)).toISOString();
    const iso = raw.match(/\b(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?\b/i);
    if (iso) {
      const value = iso[0].replace(' ', 'T');
      if (iso[7]) { const n = Date.parse(value); return Number.isFinite(n) ? new Date(n).toISOString() : null; }
      return inZoneToEpoch(+iso[1],+iso[2],+iso[3],+iso[4],+iso[5],+(iso[6]||0),zone);
    }
    let m = raw.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})[,]?\s+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?\b/i);
    if (m) {
      let h=+m[4]; if (m[7]) { h%=12; if (m[7].toUpperCase()==='PM') h+=12; }
      return inZoneToEpoch(+m[3],+m[2],+m[1],h,+m[5],+(m[6]||0),zone);
    }
    const months = 'january february march april may june july august september october november december'.split(' ');
    const monthPart = '(January|February|March|April|May|June|July|August|September|October|November|December)';
    m = raw.match(new RegExp(`\\b${monthPart}\\s+(\\d{1,2})(?:st|nd|rd|th)?[,]?\\s+(\\d{4})[,]?\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*(AM|PM)?\\b`, 'i'));
    if (m) { let h=+m[4]; if (m[7]) { h%=12; if (m[7].toUpperCase()==='PM')h+=12; } return inZoneToEpoch(+m[3],months.indexOf(m[1].toLowerCase())+1,+m[2],h,+m[5],+(m[6]||0),zone); }
    m = raw.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${monthPart}[,]?\\s+(\\d{4})[,]?\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*(AM|PM)?\\b`, 'i'));
    if (m) { let h=+m[4]; if (m[7]) { h%=12; if (m[7].toUpperCase()==='PM')h+=12; } return inZoneToEpoch(+m[3],months.indexOf(m[2].toLowerCase())+1,+m[1],h,+m[5],+(m[6]||0),zone); }
    return null;
  }

  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  function isValidDate(value) {
    if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }
  function isValidTimeZone(value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date()); return true; } catch { return false; }
  }
  function normalizeSemesterConfig(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const semesterStart = typeof raw.semesterStart === 'string' ? raw.semesterStart.trim() : '';
    const semesterEnd = typeof raw.semesterEnd === 'string' ? raw.semesterEnd.trim() : '';
    const timezone = typeof raw.timezone === 'string' ? raw.timezone.trim() : '';
    if (!isValidDate(semesterStart) || !isValidDate(semesterEnd) || semesterStart > semesterEnd || !isValidTimeZone(timezone)) return null;
    let semesterName = null;
    if (raw.semesterName != null) {
      if (typeof raw.semesterName !== 'string') return null;
      semesterName = raw.semesterName.replace(/\s+/g, ' ').trim().slice(0, 80) || null;
    }
    let updatedAt = null;
    if (raw.updatedAt != null) {
      if (!isValidDate(raw.updatedAt)) return null;
      updatedAt = raw.updatedAt;
    }
    const fetchedAt = typeof raw.fetchedAt === 'string' && Number.isFinite(Date.parse(raw.fetchedAt)) ? raw.fetchedAt : null;
    return { semesterName, semesterStart, semesterEnd, timezone, updatedAt, fetchedAt };
  }
  function resolveSemester({ preferences = {}, remoteSemesterConfig = null, manualSemesterOverride = false, fallbackStart, fallbackEnd, fallbackZone }) {
    const remote = normalizeSemesterConfig(remoteSemesterConfig);
    const manual = manualSemesterOverride === true &&
      isValidDate(preferences.semesterStart) && isValidDate(preferences.semesterEnd) &&
      preferences.semesterStart <= preferences.semesterEnd;
    const userZone = isValidTimeZone(preferences.lmsTimeZone) ? preferences.lmsTimeZone : null;
    const start = manual ? preferences.semesterStart : remote?.semesterStart || fallbackStart;
    const end = manual ? preferences.semesterEnd : remote?.semesterEnd || fallbackEnd;
    const timezone = manual ? (userZone || fallbackZone) : (remote?.timezone || userZone || fallbackZone);
    return {
      start, end, timezone,
      source: manual ? 'manual' : remote ? 'remote' : 'fallback',
      name: remote?.semesterName || null,
      updatedAt: remote?.updatedAt || null,
      fetchedAt: remote?.fetchedAt || null
    };
  }
  globalThis.LmsDates = { parse, defaultZone, isValidDate, isValidTimeZone, normalizeSemesterConfig, resolveSemester };
  globalThis.LmsSemester = { isValidDate, isValidTimeZone, normalizeSemesterConfig, resolveSemester };
})();
