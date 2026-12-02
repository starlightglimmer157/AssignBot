'use strict';
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== 'MTA_PARSE_HTML') return false;
  try {
    const doc = new DOMParser().parseFromString(String(msg.html || ''), 'text/html'), clean = s => String(s || '').replace(/\s+/g, ' ').trim();
    const links = [...doc.querySelectorAll('a[href]')].map(a => { try { const u = new URL(a.href, msg.baseUrl); if (u.protocol !== 'https:' || u.hostname !== 'lmsug25.iiitkottayam.ac.in') return null; u.hash = ''; return { url: u.href, text: clean(a.textContent), title: clean(a.getAttribute('title') || a.getAttribute('aria-label')) }; } catch { return null; } }).filter(Boolean);
    const rows = [...doc.querySelectorAll('tr')], find = label => rows.find(r => clean(r.querySelector('th, .cell.c0, td:first-child')?.textContent).toLowerCase().replace(/:$/, '').includes(label)), value = r => r && (r.querySelector('td:last-child, .cell.c1:last-child') || r);
    const dueRow = find('due date') || find('due');
    let dueNode = value(dueRow);
    if (!dueNode) {
      const dateBlocks = [...doc.querySelectorAll('.activity-dates, .activitydates, [data-region="activity-dates"]')];
      dueNode = dateBlocks.map(block => [...block.querySelectorAll('*')].find(el => /^due(?:\s+date)?\s*:/i.test(clean(el.textContent)))).find(Boolean) || dateBlocks.find(block => /\bdue(?:\s+date)?\s*:/i.test(clean(block.textContent))) || null;
    }
    const rawDueText = clean(dueNode?.textContent);
    let dueDateText = rawDueText ? rawDueText.replace(/^due(?:\s+date)?\s*:\s*/i, '').trim() : null;
    if (dueDateText && !/^due(?:\s+date)?\s*:/i.test(rawDueText)) { const match = rawDueText.match(/\bdue(?:\s+date)?\s*:\s*(.+?)(?=\s+(?:opens?|opened|cut-off date|available until):|$)/i); if (match) dueDateText = match[1].trim(); }
    const dueIsExplicit = !!dueRow || /^due(?:\s+date)?\s*:/i.test(rawDueText);
    const machine = dueIsExplicit ? (dueNode?.matches?.('time[datetime], [data-timestamp], [data-date]') ? dueNode : dueNode?.querySelector('time[datetime], [data-timestamp], [data-date]') || dueNode?.closest('time[datetime], [data-timestamp], [data-date]')) : null;
    const raw = machine?.getAttribute('datetime') || machine?.getAttribute('data-timestamp') || machine?.getAttribute('data-date');
    const dueAt = globalThis.LmsDates?.parse(raw || '', msg.timeZone) || globalThis.LmsDates?.parse(dueDateText || '', msg.timeZone) || null;
    const modifiedNode = value(find('last modified')) || value(find('submission date'));
    const modifiedMachine = modifiedNode?.querySelector('time[datetime], [data-timestamp], [data-date]');
    const modifiedRaw = modifiedMachine?.getAttribute('datetime') || modifiedMachine?.getAttribute('data-timestamp') || modifiedMachine?.getAttribute('data-date');
    const modifiedEpoch = modifiedRaw && /^\d{10,13}$/.test(modifiedRaw), modifiedHasZone = modifiedRaw && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(modifiedRaw);
    const modifiedMs = !modifiedRaw ? null : modifiedEpoch ? Number(modifiedRaw) * (modifiedRaw.length === 10 ? 1000 : 1) : modifiedHasZone ? Date.parse(modifiedRaw) : NaN;
    const submittedAt = Number.isFinite(modifiedMs) ? new Date(modifiedMs).toISOString() : null;
    const breadcrumbLinks = [...doc.querySelectorAll('.breadcrumb a[href], .breadcrumb-item a[href], nav[aria-label="breadcrumb"] a[href]')];
    const courseAnchor = breadcrumbLinks.find(a => { try { return /\/course\/view\.php/.test(new URL(a.href, msg.baseUrl).pathname); } catch { return false; } }) || null;
    const activeCourse = courseAnchor?.closest('li, .breadcrumb-item') || doc.querySelector('[data-region="course-header"] h1');
    const courseLabels = [courseAnchor?.getAttribute('title'), courseAnchor?.getAttribute('aria-label'), courseAnchor?.textContent, activeCourse?.textContent, doc.querySelector('[data-region="course-header"] h1')?.textContent].map(clean).filter(Boolean);
    const codePattern = /\b([A-Z]{2,6}\d{2,5})\b/;
    const courseCode = courseLabels.map(v => v.match(codePattern)?.[1]).find(Boolean) || null;
    let courseName = null;
    for (const label of courseLabels) {
      const withCode = courseCode && label.match(new RegExp(`\\b${courseCode}\\s*[:|–—-]\\s*(.+)$`, 'i'));
      const stripped = courseCode ? clean(label.replace(new RegExp(`\\b${courseCode}\\b`, 'i'), '').replace(/^[\s:|–—-]+|[\s:|–—-]+$/g, '')) : label;
      const candidate = clean(withCode?.[1] || stripped);
      if (candidate && candidate.length > 2 && !/^assignments?$/i.test(candidate) && !/^(course|dashboard|home)$/i.test(candidate)) { courseName = candidate; break; }
    }
    const courseUrlObject = courseAnchor?.href ? new URL(courseAnchor.href, msg.baseUrl) : null;
    if (courseUrlObject) courseUrlObject.hash = '';
    const courseUrl = courseUrlObject && /\/course\/view\.php/.test(courseUrlObject.pathname) ? courseUrlObject.href : null;
    const accountFromDoc = () => {
      const scope = doc.querySelector('#usernavigation, .usermenu, [data-region="user-menu"]');
      const link = scope?.querySelector('a[href*="/user/profile.php?id="], a[href*="/user/view.php?id="]') ||
        doc.querySelector('.navbar a[href*="/user/profile.php?id="], header a[href*="/user/profile.php?id="]');
      let userId = null;
      if (link) { try { userId = new URL(link.getAttribute('href'), msg.baseUrl).searchParams.get('id'); } catch {} }
      if (!userId) userId = doc.querySelector('[data-userid]')?.getAttribute('data-userid') || null;
      const menu = doc.querySelector('#user-menu-toggle, .usermenu, [data-region="user-menu"]') || scope;
      const nodes = [menu?.querySelector('.usertext'), menu?.querySelector('.userfullname'), menu?.querySelector('.user-fullname'), menu?.querySelector('img.userpicture'), link, menu];
      const ignore = /^(user menu|profile|profile picture|logout|log out|dashboard|grades|calendar|messages|notifications|edit profile|preferences|view profile)$/i;
      let fullName = null;
      for (const node of nodes) {
        if (!node) continue;
        const text = clean(node.getAttribute?.('alt') || node.getAttribute?.('aria-label') || node.textContent).replace(/^picture of\s+/i, '').trim();
        if (text && text.length <= 80 && !ignore.test(text)) { fullName = text; break; }
      }
      return userId || fullName ? { userId: userId ? String(userId) : null, fullName: fullName || null } : null;
    };
    reply({ ok: true, links, fields: { title: clean(doc.querySelector('#page-header h1, h1.h2, h1')?.textContent || doc.title), courseName, courseCode, courseUrl, account: accountFromDoc(), dueAt, dueDateText, submittedAt, dueDiagnostic: dueAt ? null : (dueRow || dueNode ? 'LMS displayed a due date without a timezone-qualified absolute value.' : 'No explicit due-date field was found.'), submissionStatus: clean(value(find('submission status'))?.textContent) || 'unknown', gradingStatus: clean(value(find('grading status'))?.textContent) || null } });
  } catch (e) { reply({ ok: false, error: e.message }); }
  return true;
});
