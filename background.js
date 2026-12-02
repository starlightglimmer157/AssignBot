'use strict';
importScripts('date-utils.js');
const ORIGIN = 'https://lmsug25.iiitkottayam.ac.in';
const SEMESTER_CONFIG_URL = 'https://raw.githubusercontent.com/starlightglimmer157/assign-bot/main/semester-config.json';
const SEMESTER_CONFIG_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const SEMESTER_CONFIG_ALARM_MINUTES = 12 * 60;
const TERM_START = '2026-07-20', TERM_END = '2026-11-11';
const MAX_ASSIGNMENT_PAGES = 250;
const isRateLimited = e => /\(429\)|\(503\)|\b429\b|\b503\b|too many requests|rate limit/i.test(e?.message || '');
const KEYS = ['assignments', 'accounts', 'activeAccountKey', 'scanState', 'preferences', 'notificationHistory', 'manualSemesterOverride', 'remoteSemesterConfig'];
const DEFAULTS = {
  assignments: [],
  accounts: {},
  activeAccountKey: null,
  scanState: { lastAttemptAt: null, lastSuccessAt: null, error: null, diagnostics: [] },
  preferences: {
    reminders: { 7200: true, 4320: true, 2880: true, 1440: true },
    notifyNew: true,
    notifyDeadlineChanges: true,
    scanMinutes: 30,
    semesterStart: '2026-07-20',
    semesterEnd: '2026-11-11',
    lmsTimeZone: 'Asia/Kolkata'
  },
  manualSemesterOverride: false,
  remoteSemesterConfig: null,
  notificationHistory: {}
};

const nowIso = () => new Date().toISOString();
const normText = s => String(s || '').replace(/\s+/g, ' ').trim();
const normName = s => normText(s).toLowerCase();
const isOurUrl = raw => { try { const u = new URL(raw); return u.protocol === 'https:' && u.hostname === 'lmsug25.iiitkottayam.ac.in'; } catch { return false; } };
const canonical = raw => { const u = new URL(raw); u.hash = ''; return u.href; };
const stableId = (url, aid) => aid ? `assignment:${aid}` : `url:${canonical(url)}`;
const courseKey = raw => { try { const u = new URL(raw); return /\/course\/view\.php/.test(u.pathname) ? `${u.origin}${u.pathname}?id=${u.searchParams.get('id') || ''}` : canonical(raw); } catch { return raw; } };

// ---------- Account identity ----------
// The LMS session can belong to a different account after a sign-in/sign-out, so every
// saved assignment is tagged with the account that was signed in when it was discovered.
function accountKeyOf(account) {
  if (!account) return null;
  const userId = account.userId != null ? String(account.userId).trim() : '';
  if (userId) return `user:${userId}`;
  const name = normName(account.fullName || account.username);
  return name ? `name:${name}` : null;
}
function sameAccount(a, b) {
  if (!a || !b) return false;
  if (a.userId && b.userId) return String(a.userId) === String(b.userId);
  const an = normName(a.fullName || a.username), bn = normName(b.fullName || b.username);
  return !!an && an === bn;
}
function belongsToActiveAccount(a, s) {
  return s.activeAccountKey ? a.accountKey === s.activeAccountKey : !a.accountKey;
}
async function rememberAccount(account) {
  if (!account) return null;
  const key = accountKeyOf(account);
  if (!key) return null;
  const latest = await state(), prev = latest.accounts[key] || {}, now = nowIso();
  const record = {
    ...prev,
    key,
    userId: account.userId != null ? String(account.userId) : prev.userId || null,
    fullName: account.fullName || prev.fullName || null,
    username: account.username || prev.username || null,
    firstSeenAt: prev.firstSeenAt || now,
    lastSeenAt: now
  };
  await chrome.storage.local.set({ accounts: { ...latest.accounts, [key]: record }, activeAccountKey: key });
  return key;
}

// ---------- Semester helpers ----------
function todayInZone(prefs = DEFAULTS.preferences) {
  const zone = prefs?.lmsTimeZone || DEFAULTS.preferences.lmsTimeZone;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const get = type => parts.find(p => p.type === type)?.value;
    if (get('year') && get('month') && get('day')) return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {}
  return new Date().toISOString().slice(0, 10);
}
function semesterEnd(prefs = DEFAULTS.preferences) { return prefs?.semesterEnd || TERM_END; }
function semesterHasEnded(prefs = DEFAULTS.preferences) { return todayInZone(prefs) > semesterEnd(prefs); }
// Stable, locale-independent text for locally created deadlines so that date-only
// parsing can never swap day and month.
function formatInZone(ms, zone = DEFAULTS.preferences.lmsTimeZone) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
    const get = type => parts.find(p => p.type === type)?.value;
    if (get('year')) return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  } catch {}
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function dayInZone(value, prefs = DEFAULTS.preferences) {
  const n = Date.parse(value);
  if (!Number.isFinite(n)) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: prefs?.lmsTimeZone || DEFAULTS.preferences.lmsTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(n));
    const get = type => parts.find(p => p.type === type)?.value;
    if (get('year')) return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {}
  return new Date(n).toISOString().slice(0, 10);
}
// True when the deadline belongs to a semester that is already over. Such work must not
// be reported as "overdue": the semester itself has ended.
function deadlineInEndedSemester(dueAt, prefs = DEFAULTS.preferences) {
  if (!semesterHasEnded(prefs)) return false;
  if (!dueAt) return true;
  const day = dayInZone(dueAt, prefs);
  return !day || day <= semesterEnd(prefs);
}

function inDateRange(value, start, end, prefs) { const day = value ? dayInZone(value, prefs) : null; return !!day && day >= start && day <= end; }
function isCurrentSemester(a, prefs = DEFAULTS.preferences) {
  if (a.custom) return true;
  const start = prefs.semesterStart || TERM_START, end = prefs.semesterEnd || TERM_END, text = String(a.dueDateText || ''), months = 'january february march april may june july august september october november december'.split(' ');
  let m = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/), day = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
  if (!day) {
    m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December)[,]?\s+(\d{4})\b/i) ||
        text.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(\d{4})\b/i);
    if (m) { const isDayFirst = /^\d/.test(m[0]); day = isDayFirst ? `${m[3]}-${String(months.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}` : `${m[3]}-${String(months.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`; }
  }
  if (!day) { m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); day = m?.[0] || null; }
  if (!day && a.dueAt) day = dayInZone(a.dueAt, prefs);
  return (!!day && day >= start && day <= end) || inDateRange(a.completedAt || a.submittedAt, start, end, prefs) || inDateRange(a.dashboardListedAt, start, end, prefs);
}

// Effective semester dates, in strict precedence order:
//   1. the user's saved override, 2. the admin config fetched from GitHub, 3. bundled defaults.
function resolveSemester(s) {
  return LmsSemester.resolveSemester({
    preferences: s.preferences,
    remoteSemesterConfig: s.remoteSemesterConfig,
    manualSemesterOverride: s.manualSemesterOverride === true,
    fallbackStart: TERM_START,
    fallbackEnd: TERM_END,
    fallbackZone: DEFAULTS.preferences.lmsTimeZone
  });
}

async function state() {
  const saved = await chrome.storage.local.get(KEYS);
  const prefs = saved.preferences && typeof saved.preferences === 'object' ? saved.preferences : {};
  const reminders = Object.fromEntries(Object.keys(DEFAULTS.preferences.reminders).map(k => [k, prefs.reminders?.[k] ?? DEFAULTS.preferences.reminders[k]]));
  const base = {
    ...DEFAULTS,
    ...saved,
    assignments: Array.isArray(saved.assignments) ? saved.assignments : [],
    accounts: saved.accounts && typeof saved.accounts === 'object' ? { ...saved.accounts } : {},
    activeAccountKey: typeof saved.activeAccountKey === 'string' ? saved.activeAccountKey : null,
    manualSemesterOverride: saved.manualSemesterOverride === true,
    remoteSemesterConfig: saved.remoteSemesterConfig && typeof saved.remoteSemesterConfig === 'object' ? saved.remoteSemesterConfig : null,
    notificationHistory: saved.notificationHistory && typeof saved.notificationHistory === 'object' ? { ...saved.notificationHistory } : {},
    preferences: { ...DEFAULTS.preferences, ...prefs, reminders },
    scanState: { ...DEFAULTS.scanState, ...(saved.scanState && typeof saved.scanState === 'object' ? saved.scanState : {}) }
  };
  const semester = resolveSemester(base);
  return {
    ...base,
    semester,
    // Same shape as `preferences`, with semester fields replaced by the resolved values so
    // every existing boundary check automatically follows the admin/override decision.
    semesterPrefs: { ...base.preferences, semesterStart: semester.start, semesterEnd: semester.end, lmsTimeZone: semester.timezone }
  };
}

async function storeAssignment(a) {
  const s = await state(), now = nowIso();
  const sameOwner = x => (x.accountKey || null) === (a.accountKey || null);
  // Assignments are per account: the same LMS assignment can legitimately be visible to
  // two accounts (shared course), so an exact account match wins. A legacy record with no
  // owner is adopted by the first account that re-discovers it.
  const prev = s.assignments.find(x => x.id === a.id && sameOwner(x)) ||
    (a.accountKey ? s.assignments.find(x => x.id === a.id && !x.accountKey) : null);
  const merged = {
    ...prev,
    ...a,
    firstSeenAt: prev?.firstSeenAt || now,
    lastSeenAt: now,
    completedAt: a.completed ? (a.submittedAt || prev?.completedAt || now) : null,
    lastChangedAt: prev && (prev.dueAt !== a.dueAt || prev.title !== a.title || prev.submissionStatus !== a.submissionStatus) ? now : (prev?.lastChangedAt || now)
  };
  const changedDue = !!prev && prev.dueAt !== a.dueAt;
  // Remove only this account's previous copy (plus any same-owner duplicate); other
  // accounts' copies of the same assignment id must survive.
  const remaining = s.assignments.filter(x => x !== prev && !(x.id === a.id && sameOwner(x)));
  await chrome.storage.local.set({ assignments: [...remaining, merged] });
  if (prev && changedDue && !prev.dismissed && s.preferences.notifyDeadlineChanges) {
    await notify(`change:${a.accountKey || 'default'}:${a.id}:${a.dueAt || 'undated'}`, 'Deadline changed', `${a.title}: ${a.dueDateText || 'deadline is now unknown'}`);
  }
  return { merged, existed: !!prev };
}

async function addCustomAssignment(input = {}) {
  const courseName = normText(input.courseName), title = normText(input.title), dueMs = Date.parse(input.dueAt || '');
  if (!courseName || !title || !Number.isFinite(dueMs)) throw Error('Enter a subject, assignment name, and valid deadline.');
  const now = nowIso(), dueAt = new Date(dueMs).toISOString(), s = await state();
  const assignment = {
    id: `custom:${crypto.randomUUID()}`, custom: true, source: 'custom', accountKey: s.activeAccountKey || null,
    courseName, courseCode: null, title, customDescription: String(input.description || '').trim(), dueAt,
    dueDateText: formatInZone(dueMs, s.semesterPrefs.lmsTimeZone), completed: false, submissionStatus: 'Not submitted',
    gradingStatus: null, createdAt: now, firstSeenAt: now, lastSeenAt: now, lastChangedAt: now
  };
  await chrome.storage.local.set({ assignments: [...s.assignments, assignment] });
  await schedule();
  return { ok: true, assignment };
}

async function setCustomCompleted(id, completed) {
  const s = await state(), now = nowIso();
  const assignments = s.assignments.map(a => a.id === id && a.custom ? { ...a, completed: !!completed, completedAt: completed ? now : null, lastChangedAt: now } : a);
  if (!assignments.some(a => a.id === id && a.custom)) throw Error('Custom assignment was not found.');
  await chrome.storage.local.set({ assignments });
  await schedule();
  return { ok: true };
}

async function notify(key, title, message) {
  const s = await state(); if (s.notificationHistory[key]) return;
  try {
    await chrome.notifications.create(key, { type: 'basic', iconUrl: 'icons/icon128.png', title, message });
  } catch {
    // Notification failures (blocked permission, OS issue) must not abort a scan.
  }
  s.notificationHistory[key] = nowIso(); await chrome.storage.local.set({ notificationHistory: s.notificationHistory });
}

function classifyAssignment(page) {
  if (!page?.isAssignment || !page.url || !page.assignmentId || !page.title) return null;
  const statusText = String(page.submissionStatus || ''), gradingText = String(page.gradingStatus || '');
  // "Not graded" / "Not released" must not be read as a successful grade.
  const graded = /\b(?:graded|released)\b/i.test(gradingText) && !/\bnot\s+(?:yet\s+)?(?:graded|released)\b/i.test(gradingText);
  const submitted = /submitted for grading|submitted|draft submitted/i.test(statusText) || graded;
  const completed = submitted && !/no submission|not submitted/i.test(statusText);
  return {
    id: stableId(page.url, page.assignmentId), assignmentId: String(page.assignmentId), title: page.title,
    courseName: page.courseName, courseCode: page.courseCode || null, courseUrl: page.courseUrl || null,
    url: canonical(page.url), dueAt: page.dueAt && Number.isFinite(Date.parse(page.dueAt)) ? new Date(page.dueAt).toISOString() : null,
    dueDateText: page.dueDateText || null, submittedAt: page.submittedAt || null, submissionStatus: page.submissionStatus || 'unknown',
    gradingStatus: page.gradingStatus || null, completed, needsVerification: !page.dueAt, diagnostic: page.dueDiagnostic || null, source: 'lms-page'
  };
}

async function extractTab(tabId) { try { return await chrome.tabs.sendMessage(tabId, { type: 'MTA_GET_PAGE' }); } catch { return null; } }

async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (e) {
    if (e?.name === 'AbortError') throw Error('Page request timed out.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Admin semester config ----------
// The admin config is plain data, never executable code. A failed or invalid fetch is
// ignored so the last valid config (or the bundled defaults) keeps working offline.
let semesterRefreshInFlight = null;
function refreshRemoteSemesterConfig({ force = false } = {}) {
  if (semesterRefreshInFlight) return semesterRefreshInFlight;
  semesterRefreshInFlight = (async () => {
    const current = await state(), cached = current.remoteSemesterConfig;
    const fetchedAt = cached?.fetchedAt ? Date.parse(cached.fetchedAt) : NaN;
    if (!force && Number.isFinite(fetchedAt) && Date.now() - fetchedAt < SEMESTER_CONFIG_MAX_AGE_MS) {
      return { ok: true, skipped: true, config: cached };
    }
    try {
      const response = await fetchWithTimeout(SEMESTER_CONFIG_URL, { cache: 'no-store', credentials: 'omit' }, 10000);
      if (!response.ok) throw Error(`Config request failed (${response.status}).`);
      const text = await response.text();
      if (text.length > 20000) throw Error('Config response is unexpectedly large.');
      let raw;
      try { raw = JSON.parse(text); } catch { throw Error('Config is not valid JSON.'); }
      const config = LmsSemester.normalizeSemesterConfig(raw);
      if (!config) throw Error('Config failed validation.');
      const stored = { ...config, fetchedAt: nowIso() };
      await chrome.storage.local.set({ remoteSemesterConfig: stored });
      await schedule();
      return { ok: true, config: stored };
    } catch (e) {
      // Fail silently: keep the last valid remoteSemesterConfig or bundled fallback.
      return { ok: false, error: e.message, config: cached || null };
    }
  })().finally(() => { semesterRefreshInFlight = null; });
  return semesterRefreshInFlight;
}

let offscreenReady = null;
// Account detection and a scan can overlap, so creating the offscreen parser must be
// serialized; two concurrent createDocument calls would fail.
function ensureOffscreen() {
  if (!chrome.offscreen) return Promise.reject(Error('This Chrome version does not support the required offscreen HTML parser.'));
  if (!offscreenReady) {
    offscreenReady = (async () => {
      let hasOffscreen = false;
      if (chrome.offscreen.hasDocument) hasOffscreen = await chrome.offscreen.hasDocument();
      else if (chrome.runtime.getContexts) hasOffscreen = (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')] })).length > 0;
      else if (typeof clients !== 'undefined' && clients.matchAll) hasOffscreen = (await clients.matchAll()).some(client => client.url === chrome.runtime.getURL('offscreen.html'));
      if (!hasOffscreen) await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'Parse authorized LMS HTML pages to discover assignments without displaying or modifying them.' });
    })().catch(e => { offscreenReady = null; throw e; });
  }
  return offscreenReady;
}

async function readHtml(url, timeZone = DEFAULTS.preferences.lmsTimeZone) {
  if (!isOurUrl(url)) throw Error('Blocked URL outside the configured LMS host.');
  const response = await fetchWithTimeout(url, { credentials: 'include', redirect: 'follow', cache: 'no-store' });
  if (!response.ok) throw Error(`Page request failed (${response.status}).`);
  const finalUrl = response.url;
  if (!isOurUrl(finalUrl)) throw Error('LMS redirected outside the configured host.');
  const html = await response.text();
  if (/\/login\//i.test(finalUrl) || /name=["']username["']/i.test(html)) throw Error('LMS session appears signed out. Open LMS and sign in, then scan again.');
  await ensureOffscreen();
  const parsed = await chrome.runtime.sendMessage({ type: 'MTA_PARSE_HTML', html, baseUrl: url, timeZone });
  if (!parsed?.ok) throw Error(parsed?.error || 'Could not parse LMS HTML.');
  return parsed;
}

function linksFromDoc(doc) { return doc.links || []; }
function pageFields(doc, url) {
  return { ...doc.fields, url, assignmentId: new URL(url).searchParams.get('id'), isAssignment: /\/mod\/assign\/view\.php/.test(new URL(url).pathname) };
}

// Detect the account that owns the current LMS session. A freshly fetched dashboard is
// authoritative; open tabs are only used as a fallback when the dashboard cannot be read.
async function detectActiveAccount(s) {
  s = s || await state();
  let account = null, dashboardRead = false;
  const seedPromise = readHtml(`${ORIGIN}/my/`, s.semesterPrefs.lmsTimeZone)
    .then(seed => { dashboardRead = true; return seed?.fields?.account || null; })
    .catch(() => null);
  account = await Promise.race([seedPromise, new Promise(resolve => setTimeout(() => resolve(null), 8000))]);
  if (!dashboardRead) {
    for (const tab of await chrome.tabs.query({ url: `${ORIGIN}/*` })) {
      if (tab.id == null) continue;
      const page = await extractTab(tab.id);
      if (page?.account) { account = page.account; break; }
    }
  }
  return account ? await rememberAccount(account) : null;
}

async function runScan() {
  const s = await state(), prefs = s.semesterPrefs;
  const start = nowIso(), diagnostics = [], scanned = new Set(), assignments = new Map(), dashboardAssignmentUrls = new Set(), courseTitles = new Map();
  await chrome.storage.local.set({ scanState: { ...s.scanState, lastAttemptAt: start, error: null } });

  // 1. Establish which account the current LMS session belongs to.
  const myUrl = `${ORIGIN}/my/`;
  let seed = null, dashboardRead = false;
  try { seed = await readHtml(myUrl, prefs.lmsTimeZone); dashboardRead = true; } catch (e) { diagnostics.push(`/my/: ${e.message}`); }

  let account = seed?.fields?.account || null;
  const tabPages = [];
  for (const tab of await chrome.tabs.query({ url: `${ORIGIN}/*` })) {
    if (tab.id == null) continue;
    const page = await extractTab(tab.id);
    if (!page) continue;
    tabPages.push(page);
    if (page.signedOut) diagnostics.push('An open LMS tab is signed out.');
  }
  if (!dashboardRead) account = tabPages.find(p => p.account)?.account || null;
  const detectedKey = account ? await rememberAccount(account) : null;
  const accountKey = detectedKey || s.activeAccountKey || null;

  // 2. Ignore tabs showing a different account than the one that is currently signed in,
  //    otherwise stale tabs from a previous account leak their assignments into this scan.
  const pages = account ? tabPages.filter(p => !p.account || sameAccount(p.account, account)) : tabPages;

  // One-time migration: custom assignments saved before accounts existed belong to the
  // first account detected after upgrading. Only claim them when no other account exists,
  // so a second account can never steal another account's legacy items.
  const knownAccounts = Object.keys(s.accounts);
  const onlyCurrentAccount = knownAccounts.length === 1 && knownAccounts[0] === accountKey;
  if (accountKey && (knownAccounts.length === 0 || onlyCurrentAccount) && s.assignments.some(a => !a.accountKey && a.custom)) {
    await chrome.storage.local.set({ assignments: s.assignments.map(a => !a.accountKey && a.custom ? { ...a, accountKey } : a) });
  }

  const courseQueue = [myUrl], queued = new Set([myUrl]), assignmentQueue = new Set();
  const pushCourse = url => { if (!scanned.has(url) && !queued.has(url) && courseQueue.length < 60) { queued.add(url); courseQueue.push(url); } };
  const addLinks = (links, baseUrl) => {
    const onDashboard = /^\/my(?:\/|$)/.test(new URL(baseUrl).pathname);
    for (const l of links || []) {
      if (/\/course\/view\.php/.test(l.url)) {
        pushCourse(l.url);
        const label = normText(l.title || l.text);
        if (label && !/^[A-Z]{2,6}\d{2,5}$/.test(label)) courseTitles.set(courseKey(l.url), label);
      } else if (/\/mod\/assign\/view\.php/.test(l.url)) {
        assignmentQueue.add(l.url);
        if (onDashboard) dashboardAssignmentUrls.add(l.url);
      } else if (/[?&]page=\d+/.test(l.url) && (/\/my\//.test(baseUrl) || /\/course\/view\.php/.test(baseUrl))) {
        pushCourse(l.url);
      }
    }
  };

  if (seed) addLinks(seed.links, myUrl);
  for (const page of pages) {
    addLinks(page.links, page.url);
    const a = classifyAssignment(page);
    if (a) {
      if (accountKey) a.accountKey = accountKey;
      assignments.set(a.id, a);
      assignmentQueue.add(a.url);
    }
  }

  // 3. Follow courses, pagination and assignment pages.
  for (let i = 0; i < courseQueue.length && i < 60; i++) {
    const url = courseQueue[i];
    if (scanned.has(url)) continue;
    scanned.add(url);
    try {
      const doc = await readHtml(url, prefs.lmsTimeZone);
      if (/\/course\/view\.php/.test(new URL(url).pathname) && doc.fields?.title) courseTitles.set(courseKey(url), doc.fields.courseName || doc.fields.title);
      addLinks(doc.links, url);
    } catch (e) {
      diagnostics.push(`${new URL(url).pathname}: ${e.message}`);
      if (isRateLimited(e)) { diagnostics.push('Scan stopped early because the LMS reported rate limiting.'); break; }
    }
  }

  let assignmentPagesScanned = 0;
  for (const url of assignmentQueue) {
    if (assignmentPagesScanned >= MAX_ASSIGNMENT_PAGES) { diagnostics.push(`Assignment scan stopped after ${MAX_ASSIGNMENT_PAGES} pages.`); break; }
    if (scanned.has(url)) continue;
    scanned.add(url);
    assignmentPagesScanned++;
    try {
      const doc = await readHtml(url, prefs.lmsTimeZone), a = classifyAssignment(pageFields(doc, url));
      if (a) {
        if (accountKey) a.accountKey = accountKey;
        const title = a.courseUrl && courseTitles.get(courseKey(a.courseUrl));
        if (title && (!a.courseName || a.courseName === a.courseCode || title.length > a.courseName.length)) a.courseName = title;
        assignments.set(a.id, a);
      } else diagnostics.push(`${new URL(url).pathname}: assignment title or ID could not be extracted.`);
    } catch (e) {
      diagnostics.push(`${new URL(url).pathname}: ${e.message}`);
      if (isRateLimited(e)) { diagnostics.push('Scan stopped early because the LMS reported rate limiting.'); break; }
    }
  }

  // 4. Save only this account's discoveries; other accounts' saved work is left untouched.
  const current = await state();
  const baseline = accountKey ? current.accounts?.[accountKey]?.lastSuccessAt : current.scanState.lastSuccessAt;
  let found = 0, filteredOut = 0;
  for (const a of assignments.values()) {
    if (dashboardAssignmentUrls.has(a.url)) a.dashboardListedAt = start;
    if (accountKey) a.accountKey = accountKey;
    if (!isCurrentSemester(a, prefs)) { filteredOut++; continue; }
    const result = await storeAssignment(a);
    found++;
    if (!result.existed && baseline && s.preferences.notifyNew) {
      await notify(`new:${accountKey || 'default'}:${a.id}`, 'New assignment found', `${a.courseName ? `${a.courseName}: ` : ''}${a.title}`);
    }
  }

  const attemptSucceeded = found > 0 || diagnostics.length === 0;
  const lastSuccessAt = attemptSucceeded ? nowIso() : s.scanState.lastSuccessAt;
  const error = !found ? diagnostics[0] || 'No assignments matched the semester dates. Check the semester settings or open your current LMS dashboard and scan again.' : null;
  await chrome.storage.local.set({ scanState: { lastAttemptAt: start, lastSuccessAt, error, diagnostics: diagnostics.slice(0, 100), found, filteredOut, assignmentPagesScanned: assignmentPagesScanned, accountKey } });
  if (accountKey && attemptSucceeded) {
    const after = await state(), record = after.accounts[accountKey];
    if (record) await chrome.storage.local.set({ accounts: { ...after.accounts, [accountKey]: { ...record, lastSuccessAt } } });
  }
  await schedule();
  return { found, diagnostics, error, filteredOut, assignmentPagesScanned: assignmentPagesScanned, accountKey };
}

// Coalesce overlapping scans (manual Refresh + periodic alarm) so duplicate discoveries
// and duplicate notifications cannot race each other.
let scanInFlight = null;
function scan() {
  if (scanInFlight) return scanInFlight;
  scanInFlight = runScan().finally(() => { scanInFlight = null; });
  return scanInFlight;
}

async function schedule() {
  const s = await state(), prefs = s.semesterPrefs;
  for (const alarm of await chrome.alarms.getAll()) if (alarm.name.startsWith('reminder:')) await chrome.alarms.clear(alarm.name);
  for (const a of s.assignments) {
    if (!a.dueAt || a.completed || a.dismissed || !isCurrentSemester(a, prefs) || deadlineInEndedSemester(a.dueAt, prefs)) continue;
    const due = Date.parse(a.dueAt);
    if (!Number.isFinite(due)) continue;
    for (const [mins, enabled] of Object.entries(s.preferences.reminders)) {
      const key = `${a.accountKey || 'default'}:${a.id}:${mins}`;
      if (!enabled || s.notificationHistory[key]) continue;
      const when = due - Number(mins) * 60000;
      if (when > Date.now()) chrome.alarms.create(`reminder:${key}`, { when });
    }
  }
  await updateBadge(s);
}

async function updateBadge(s) {
  s = s || await state();
  const now = Date.now(), prefs = s.semesterPrefs;
  const urgent = s.assignments.some(a => belongsToActiveAccount(a, s) && !a.completed && !a.dismissed && a.dueAt && isCurrentSemester(a, prefs) && !deadlineInEndedSemester(a.dueAt, prefs) && Date.parse(a.dueAt) > now && Date.parse(a.dueAt) - now <= 86400000);
  await chrome.action.setBadgeBackgroundColor({ color: '#f4bd4f' });
  await chrome.action.setBadgeText({ text: urgent ? '!' : '' });
}

chrome.runtime.onInstalled.addListener(async () => {
  const raw = await chrome.storage.local.get(['manualSemesterOverride', 'preferences']);
  const s = await state();
  await chrome.storage.local.set({ ...Object.fromEntries(KEYS.map(k => [k, s[k]])) });
  // Users who customised dates before this feature existed keep their choice instead of
  // being silently switched to the admin default on upgrade.
  if (raw.manualSemesterOverride === undefined) {
    const p = raw.preferences && typeof raw.preferences === 'object' ? raw.preferences : {};
    const customised = (p.semesterStart && p.semesterStart !== DEFAULTS.preferences.semesterStart) ||
      (p.semesterEnd && p.semesterEnd !== DEFAULTS.preferences.semesterEnd);
    if (customised) await chrome.storage.local.set({ manualSemesterOverride: true });
  }
  chrome.alarms.create('periodic-scan', { periodInMinutes: 30 });
  chrome.alarms.create('semester-config-refresh', { periodInMinutes: SEMESTER_CONFIG_ALARM_MINUTES });
  await refreshRemoteSemesterConfig({ force: true });
  await schedule();
});
chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create('periodic-scan', { periodInMinutes: 30 });
  chrome.alarms.create('semester-config-refresh', { periodInMinutes: SEMESTER_CONFIG_ALARM_MINUTES });
  await refreshRemoteSemesterConfig({ force: true });
  await schedule();
});
chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name === 'periodic-scan') {
    try { await scan(); } catch (e) { const s = await state(); await chrome.storage.local.set({ scanState: { ...s.scanState, error: e.message } }); }
    return;
  }
  if (alarm.name === 'semester-config-refresh') {
    await refreshRemoteSemesterConfig({ force: true });
    return;
  }
  if (alarm.name.startsWith('reminder:')) {
    const raw = alarm.name.slice('reminder:'.length), match = raw.match(/^(.*):(\d+)$/), owner = match?.[1], mins = match ? Number(match[2]) : 0, s = await state(), prefs = s.semesterPrefs;
    const a = owner ? s.assignments.find(x => `${x.accountKey || 'default'}:${x.id}` === owner) : null;
    if (a && !a.completed && !a.dismissed && isCurrentSemester(a, prefs) && !deadlineInEndedSemester(a.dueAt, prefs) && a.dueAt && Date.parse(a.dueAt) > Date.now() && Date.parse(a.dueAt) - mins * 60000 <= Date.now()) {
      const interval = mins % 1440 === 0 ? `${mins / 1440} day${mins === 1440 ? '' : 's'}` : `${mins / 60} hours`;
      await notify(raw, `${interval} until deadline`, `${a.courseName ? `${a.courseName}: ` : ''}${a.title}`);
    }
    await updateBadge(s);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'MTA_SCAN') { scan().then(reply).catch(e => reply({ error: e.message })); return true; }
  if (msg?.type === 'MTA_GET_STATE') { state().then(reply).catch(e => reply({ error: e.message })); return true; }
  if (msg?.type === 'MTA_DETECT_ACCOUNT') { detectActiveAccount().then(key => reply({ ok: true, activeAccountKey: key })).catch(e => reply({ error: e.message })); return true; }
  if (msg?.type === 'MTA_SAVE_PREFS') {
    (async () => {
      const s = await state();
      const p = { ...s.preferences, ...msg.preferences, reminders: { ...s.preferences.reminders, ...(msg.preferences?.reminders || {}) } };
      if (msg.manualSemesterOverride === true) {
        if (!LmsSemester.isValidDate(p.semesterStart) || !LmsSemester.isValidDate(p.semesterEnd) || p.semesterStart > p.semesterEnd) throw Error('Semester dates must be valid YYYY-MM-DD values with the start on or before the end.');
        if (!LmsSemester.isValidTimeZone(p.lmsTimeZone)) throw Error('Choose a valid LMS timezone.');
      }
      const updates = { preferences: p };
      if (typeof msg.manualSemesterOverride === 'boolean') updates.manualSemesterOverride = msg.manualSemesterOverride;
      await chrome.storage.local.set(updates);
      await schedule();
      return { preferences: p, manualSemesterOverride: updates.manualSemesterOverride ?? s.manualSemesterOverride };
    })().then(reply).catch(e => reply({ error: e.message }));
    return true;
  }
  if (msg?.type === 'MTA_RESET_SEMESTER_OVERRIDE') {
    (async () => { await chrome.storage.local.set({ manualSemesterOverride: false }); await schedule(); return { ok: true }; })().then(reply).catch(e => reply({ error: e.message }));
    return true;
  }
  if (msg?.type === 'MTA_REFRESH_SEMESTER_CONFIG') { refreshRemoteSemesterConfig().then(reply).catch(e => reply({ ok: false, error: e.message })); return true; }
  if (msg?.type === 'MTA_ADD_CUSTOM') { addCustomAssignment(msg.assignment).then(reply).catch(e => reply({ error: e.message })); return true; }
  if (msg?.type === 'MTA_CUSTOM_COMPLETE') { setCustomCompleted(msg.id, msg.completed).then(reply).catch(e => reply({ error: e.message })); return true; }
  if (msg?.type === 'MTA_DISMISS') {
    (async () => {
      const s = await state(), now = nowIso();
      const scoped = msg.accountKey !== undefined;
      const assignments = s.assignments.map(a => a.id === msg.id && (!scoped || (a.accountKey || null) === (msg.accountKey || null)) ? { ...a, dismissed: true, dismissedAt: now, lastChangedAt: now } : a);
      await chrome.storage.local.set({ assignments });
      await schedule();
      return { ok: true };
    })().then(reply).catch(e => reply({ error: e.message }));
    return true;
  }
  return false;
});
