'use strict';
const $ = s => document.querySelector(s), list = $('#list'), notice = $('#notice');
const TERM_START = '2026-07-20', TERM_END = '2026-11-11';
const escapeHtml = s => String(s || '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const asDate = s => { const n = Date.parse(s || ''); return Number.isFinite(n) ? n : null; };
const calendarDay = text => { const s = String(text || ''); let m = s.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/); if (m) return `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`; const months='january february march april may june july august september october november december'.split(' '); m=s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December)[,]?\s+(\d{4})\b/i)||s.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(\d{4})\b/i); if(m){const isDayFirst=/^\d/.test(m[0]);return isDayFirst?`${m[3]}-${String(months.indexOf(m[2].toLowerCase())+1).padStart(2,'0')}-${String(m[1]).padStart(2,'0')}`:`${m[3]}-${String(months.indexOf(m[1].toLowerCase())+1).padStart(2,'0')}-${String(m[2]).padStart(2,'0')}`;} m=s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); if (m) return m[0]; const n=Date.parse(s); return Number.isFinite(n)?new Date(n).toISOString().slice(0,10):null; };
const dayInZone = (value, prefs) => { const n = asDate(value); if (!n) return null; try { const parts = new Intl.DateTimeFormat('en-US', { timeZone: prefs?.lmsTimeZone || 'Asia/Kolkata', year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(new Date(n)); const get = t => parts.find(p => p.type === t)?.value; if (get('year')) return `${get('year')}-${get('month')}-${get('day')}`; } catch {} return new Date(n).toISOString().slice(0,10); };
const inSemester = (a,prefs) => { if(a.custom)return true; const start=prefs?.semesterStart||TERM_START,end=prefs?.semesterEnd||TERM_END, day=calendarDay(a.dueDateText)||dayInZone(a.dueAt,prefs); const dateMatch=!!day&&day>=start&&day<=end, stampMatch=value=>{const d=dayInZone(value,prefs);return !!d&&d>=start&&d<=end;}; return dateMatch||stampMatch(a.completedAt||a.submittedAt)||stampMatch(a.dashboardListedAt); };
const todayInZone = prefs => { try { const parts = new Intl.DateTimeFormat('en-US', { timeZone: prefs?.lmsTimeZone || 'Asia/Kolkata', year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(new Date()); const get = t => parts.find(p => p.type === t)?.value; if (get('year') && get('month') && get('day')) return `${get('year')}-${get('month')}-${get('day')}`; } catch {} return new Date().toISOString().slice(0,10); };
const assignmentDay = (a, prefs) => (a.custom ? dayInZone(a.dueAt, prefs) : calendarDay(a.dueDateText)) || dayInZone(a.dueAt, prefs);
const semesterInfo = prefs => { const start = prefs?.semesterStart || TERM_START, end = prefs?.semesterEnd || TERM_END, today = todayInZone(prefs); return { start, end, today, ended: today > end }; };
// Effective semester = user override, else admin config, else bundled defaults. The
// background computes the same value; the popup recomputes it from state so the two can
// never disagree about which dates are active.
const resolveSemester = s => LmsSemester.resolveSemester({
  preferences: s.preferences || {},
  remoteSemesterConfig: s.remoteSemesterConfig || null,
  manualSemesterOverride: s.manualSemesterOverride === true,
  fallbackStart: TERM_START,
  fallbackEnd: TERM_END,
  fallbackZone: 'Asia/Kolkata'
});
const semesterPrefs = (s, sem) => ({ ...(s.preferences || {}), semesterStart: sem.start, semesterEnd: sem.end, lmsTimeZone: sem.timezone });
const activeAccountName = s => { const rec = s?.activeAccountKey && s.accounts?.[s.activeAccountKey]; return rec ? (rec.fullName || rec.username || (rec.userId ? `LMS user ${rec.userId}` : s.activeAccountKey)) : null; };
function countdown(dueAt) { const delta = asDate(dueAt) - Date.now(), n = Math.abs(delta), d = Math.floor(n / 86400000), h = Math.floor(n % 86400000 / 3600000), m = Math.floor(n % 3600000 / 60000); return delta < 0 ? `Overdue by ${d}d ${h}h ${m}m` : `${d}d ${h}h ${m}m left`; }
function courseLabel(a) { const s = String(a.courseName || '').replace(/\s+/g,' ').trim(), m = s.match(/^([A-Z]{2,6}\d{2,5})\s*[:|–—-]\s*(.+)$/), code=a.courseCode||m?.[1], name=m?.[2]||s; if(name&&code&&name!==code)return `${name} · ${code}`; if(name&&name!==code)return name; if(code)return `${code} · Course name unavailable`; return 'Course name unavailable'; }
function render(s) {
  const effective = resolveSemester(s), prefs = semesterPrefs(s, effective);
  const sem = semesterInfo(prefs);
  const all = (Array.isArray(s.assignments) ? s.assignments : []).filter(a => s.activeAccountKey ? a.accountKey === s.activeAccountKey : !a.accountKey);
  const view = $('#view-mode').value, range = $('#completed-range').value;
  const accountName = activeAccountName(s), accountEl = $('#account-label');
  accountEl.hidden = !accountName;
  accountEl.textContent = accountName ? `Signed in as ${accountName}` : '';
  accountEl.title = accountName ? 'Assignments are stored separately for each LMS account.' : '';
  const subjects = [...new Set(all.map(a => String(a.courseName || '').trim()).filter(Boolean))].sort((a,b) => a.localeCompare(b));
  $('#course-options').innerHTML = subjects.map(name => `<option value="${escapeHtml(name)}"></option>`).join('');
  $('#completed-range').hidden = view !== 'completed';
  let assignments = all.filter(a => !a.dismissed && inSemester(a,prefs));
  if (view === 'pending') assignments = assignments.filter(a => !a.completed);
  else {
    assignments = assignments.filter(a => a.completed);
    if (range === '10' || range === '30') { const cutoff = Date.now() - Number(range) * 86400000; assignments = assignments.filter(a => asDate(a.completedAt) >= cutoff); }
    if (range === 'semester') assignments = assignments.filter(a => { const d = asDate(a.completedAt); if (!d) return false; const day = new Date(d).toISOString().slice(0,10); return day >= prefs.semesterStart && day <= prefs.semesterEnd; });
  }
  assignments.sort((a,b) => view === 'completed' ? (asDate(b.completedAt)||0)-(asDate(a.completedAt)||0) : (asDate(a.dueAt) ?? Infinity)-(asDate(b.dueAt) ?? Infinity));
  const scan = s.scanState || {}, sameScan = !scan.accountKey || scan.accountKey === s.activeAccountKey;
  const accountScan = s.activeAccountKey && s.accounts?.[s.activeAccountKey];
  const lastSuccess = accountScan?.lastSuccessAt || (sameScan ? scan.lastSuccessAt : null);
  $('#scan-time').textContent = lastSuccess ? `Last scan · ${new Date(lastSuccess).toLocaleString()}` : sameScan && scan.lastAttemptAt ? 'Scan attempted · no successful results yet' : 'Not scanned yet';
  notice.hidden = !(sameScan && (scan.error || (scan.diagnostics || []).length));
  if (!notice.hidden) notice.textContent = `${scan.error || 'Some LMS pages could not be scanned.'}${scan.diagnostics?.length ? ` ${scan.diagnostics.length} page diagnostic(s) recorded.` : ''}`;
  if (!assignments.length) {
    list.innerHTML = `<div class="empty"><strong>${view === 'completed' ? 'No completed assignments in this range' : 'No pending assignments for this semester'}</strong>${view === 'pending' ? 'Refresh from LMS to update your assignment list.' : 'Try another completed date range.'}</div>`;
  } else list.innerHTML = assignments.map(a => {
    const day = assignmentDay(a, prefs);
    const endedSemester = !a.completed && sem.ended && (!day || day <= sem.end);
    const overdue = !a.completed && !endedSemester && a.dueAt && asDate(a.dueAt) < Date.now();
    const urgent = !a.completed && !endedSemester && a.dueAt && asDate(a.dueAt)>Date.now() && asDate(a.dueAt)-Date.now()<=86400000;
    const status = a.completed ? '<div class="status done"><span class="symbol">✓</span><span>Completed</span></div>' : endedSemester ? '<div class="status ended"><span class="symbol">◷</span><span>Semester ended</span></div>' : overdue ? '<div class="status overdue"><span class="symbol">◷</span><span>Overdue</span></div>' : `<div class="status pending">${urgent?'<span class="attention-mark" title="Due within 24 hours">!</span>':''}<span class="symbol">◷</span><span>Pending</span></div>`;
    const dueText = a.dueDateText || (a.dueAt ? new Date(a.dueAt).toLocaleString() : 'Due date not available');
    const timer = !a.completed && !endedSemester ? (a.dueAt ? countdown(a.dueAt) : 'Time remaining unavailable') : '';
    const completedDate = a.completed && a.completedAt ? `<div class="completion-date">Completed · ${new Date(a.completedAt).toLocaleString()}</div>` : '';
    const description = a.customDescription ? `<div class="description">${escapeHtml(a.customDescription)}</div>` : '';
    const action = a.custom ? '<span class="custom-tag">Custom assignment</span>' : `<a href="${escapeHtml(a.url)}" target="_blank" rel="noreferrer">Open in LMS <span aria-hidden="true">↗</span></a>`;
    const completeAction = a.custom ? `<button class="mark-complete" data-custom-complete="${escapeHtml(a.id)}">${a.completed?'Mark pending':'Mark completed'}</button>` : '';
    return `<article class="card"><div><div class="course">${escapeHtml(courseLabel(a))}</div><div class="title">${escapeHtml(a.title || 'Untitled assignment')}</div>${description}<div class="meta"><div><strong>Due</strong> <span class="due">${escapeHtml(dueText)}</span></div>${timer ? `<div><strong>Time left</strong> <span class="countdown">${escapeHtml(timer)}</span></div>` : ''}${a.gradingStatus ? `<div><strong>Grading</strong> ${escapeHtml(a.gradingStatus)}</div>` : ''}${completedDate}</div>${action}</div>${status}<div class="card-actions">${completeAction}<button class="dismiss" data-dismiss="${escapeHtml(a.id)}" data-account="${escapeHtml(a.accountKey || '')}">Dismiss</button></div></article>`;
  }).join('');
  for (const input of document.querySelectorAll('[data-reminder]')) input.checked = !!prefs.reminders?.[input.dataset.reminder];
  $('#notify-new').checked = prefs.notifyNew !== false; $('#notify-changes').checked = prefs.notifyDeadlineChanges !== false;
  $('#semester-start').value = effective.start; $('#semester-end').value = effective.end;
  const zoneSelect = $('#lms-timezone');
  if (![...zoneSelect.options].some(o => o.value === effective.timezone)) {
    const option = document.createElement('option');
    option.value = effective.timezone; option.textContent = effective.timezone;
    zoneSelect.append(option);
  }
  zoneSelect.value = effective.timezone;
  $('#semester-source-text').textContent = effective.source === 'manual' ? 'Custom override'
    : effective.source === 'remote' ? `Admin default${effective.name ? ` (${effective.name})` : ''}` : 'Built-in default';
  $('#semester-source-text').title = `Semester ${effective.start} → ${effective.end} · ${effective.timezone}`;
  $('#reset-semester').hidden = effective.source !== 'manual';
  list.querySelectorAll('[data-dismiss]').forEach(b => b.onclick = async () => { await chrome.runtime.sendMessage({type:'MTA_DISMISS', id:b.dataset.dismiss, accountKey:b.dataset.account || null}); await refresh(); });
  list.querySelectorAll('[data-custom-complete]').forEach(b => b.onclick = async () => { const result=await chrome.runtime.sendMessage({type:'MTA_CUSTOM_COMPLETE',id:b.dataset.customComplete,completed:!b.textContent.includes('Mark pending')}); if(result?.error){notice.hidden=false;notice.textContent=result.error;} await refresh(); });
}
async function refresh() { const s = await chrome.runtime.sendMessage({type:'MTA_GET_STATE'}); if (s?.error) { notice.hidden = false; notice.textContent = s.error; return; } render(s); }
$('#scan').addEventListener('click', async () => { const b = $('#scan'); b.disabled = true; b.innerHTML = '<span>↻</span> Scanning'; notice.hidden = false; notice.textContent = 'Scanning your accessible LMS courses…'; try { const result = await chrome.runtime.sendMessage({type:'MTA_SCAN'}); if (result?.error) { notice.hidden = false; notice.textContent = result.error; } await refresh(); } catch(e) { notice.hidden = false; notice.textContent = `Scan failed: ${e.message}`; } finally { b.disabled = false; b.innerHTML = '<span>↻</span> Refresh'; } });
async function savePrefs({ manualSemesterOverride } = {}) {
  const preferences = { reminders: {}, notifyNew: $('#notify-new').checked, notifyDeadlineChanges: $('#notify-changes').checked, semesterStart: $('#semester-start').value || TERM_START, semesterEnd: $('#semester-end').value || TERM_END, lmsTimeZone: $('#lms-timezone').value || 'Asia/Kolkata' };
  for (const input of document.querySelectorAll('[data-reminder]')) preferences.reminders[input.dataset.reminder] = input.checked;
  const message = { type: 'MTA_SAVE_PREFS', preferences };
  if (typeof manualSemesterOverride === 'boolean') message.manualSemesterOverride = manualSemesterOverride;
  const result = await chrome.runtime.sendMessage(message);
  if (result?.error) { notice.hidden = false; notice.textContent = result.error; }
  return result;
}
document.querySelectorAll('input[type=checkbox]').forEach(i => i.addEventListener('change', () => savePrefs()));
document.querySelectorAll('input[type=date]').forEach(i => i.addEventListener('change', async () => { await savePrefs({ manualSemesterOverride: true }); await refresh(); }));
$('#lms-timezone').addEventListener('change', async () => { await savePrefs({ manualSemesterOverride: true }); await chrome.runtime.sendMessage({type:'MTA_SCAN'}); await refresh(); });
$('#reset-semester').addEventListener('click', async () => { const result = await chrome.runtime.sendMessage({ type: 'MTA_RESET_SEMESTER_OVERRIDE' }); if (result?.error) { notice.hidden = false; notice.textContent = result.error; } await refresh(); });
$('#view-mode').addEventListener('change', refresh); $('#completed-range').addEventListener('change', refresh);
$('#toggle-custom').addEventListener('click', () => { const form=$('#custom-form'), open=form.hidden; form.hidden=!open; $('#toggle-custom').setAttribute('aria-expanded',String(open)); if(open) $('#custom-subject').focus(); });
$('#cancel-custom').addEventListener('click', () => { $('#custom-form').reset(); $('#custom-form').hidden=true; $('#toggle-custom').setAttribute('aria-expanded','false'); });
$('#custom-form').addEventListener('submit', async event => {
  event.preventDefault();
  const due = new Date($('#custom-deadline').value);
  if (!Number.isFinite(due.getTime())) { notice.hidden=false; notice.textContent='Choose a valid deadline.'; return; }
  const button=$('#custom-form button[type="submit"]'); button.disabled=true;
  try {
    const result=await chrome.runtime.sendMessage({type:'MTA_ADD_CUSTOM',assignment:{courseName:$('#custom-subject').value,title:$('#custom-title').value,dueAt:due.toISOString(),description:$('#custom-description').value}});
    if(result?.error) throw Error(result.error);
    $('#custom-form').reset(); $('#custom-form').hidden=true; $('#toggle-custom').setAttribute('aria-expanded','false');
    await refresh(); notice.hidden=false; notice.textContent='Custom assignment saved. Its deadline reminders are scheduled.';
  } catch(error) { notice.hidden=false; notice.textContent=`Could not save assignment: ${error.message}`; }
  finally { button.disabled=false; }
});
async function load() {
  try { await chrome.runtime.sendMessage({ type: 'MTA_DETECT_ACCOUNT' }); } catch {}
  const s = await chrome.runtime.sendMessage({ type: 'MTA_GET_STATE' });
  if (s?.error) { notice.hidden = false; notice.textContent = s.error; return; }
  // A newly detected account (including the first run after upgrading) has no completed
  // scan yet. Fetch its assignments automatically so switching accounts "just works".
  const record = s.activeAccountKey ? s.accounts?.[s.activeAccountKey] : null;
  if (s.activeAccountKey && !record?.lastSuccessAt) {
    notice.hidden = false;
    notice.textContent = 'Loading assignments for this LMS account…';
    try { await chrome.runtime.sendMessage({ type: 'MTA_SCAN' }); } catch {}
  }
  await refresh();
  // Non-blocking admin-config refresh on open: the background only hits the network when
  // the cached copy is older than 6 hours, then the popup re-renders if anything changed.
  chrome.runtime.sendMessage({ type: 'MTA_REFRESH_SEMESTER_CONFIG' })
    .then(result => { if (result?.ok && !result.skipped) refresh(); })
    .catch(() => {});
}
load().catch(e => { notice.hidden = false; notice.textContent = `Could not read saved data: ${e.message}`; });
setInterval(refresh, 60000);
