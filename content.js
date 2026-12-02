(() => {
  'use strict';
  const host = 'lmsug25.iiitkottayam.ac.in';
  const canonical = raw => {
    try {
      const u = new URL(raw, location.href);
      if (u.hostname !== host || u.protocol !== 'https:') return null;
      u.hash = '';
      return u.href;
    } catch { return null; }
  };
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const links = [...document.querySelectorAll('a[href]')].map(a => ({
    url: canonical(a.href), text: clean(a.innerText || a.textContent),
    cls: String(a.className || ''), title: clean(a.getAttribute('title'))
  })).filter(x => x.url);
  const courseAnchor = [...document.querySelectorAll('.breadcrumb a[href], .breadcrumb-item a[href], nav[aria-label="breadcrumb"] a[href]')]
    .find(a => { try { return /\/course\/view\.php/.test(new URL(a.href, location.href).pathname); } catch { return false; } }) || null;
  const courseLabel = clean(courseAnchor?.getAttribute('title') || courseAnchor?.getAttribute('aria-label') || courseAnchor?.innerText || courseAnchor?.textContent || document.querySelector('[data-region="course-header"] h1')?.textContent);
  const courseCode = courseLabel.match(/\b([A-Z]{2,6}\d{2,5})\b/)?.[1] || null;
  const courseName = courseCode ? clean(courseLabel.replace(new RegExp(`\\b${courseCode}\\b`, 'i'), '').replace(/^[\s:|–—-]+|[\s:|–—-]+$/g, '')) || courseLabel : courseLabel || null;
  const courseUrl = courseAnchor ? canonical(courseAnchor.href) : null;
  const accountFromPage = () => {
    const menuScope = document.querySelector('#usernavigation, .usermenu, [data-region="user-menu"]');
    const profileLink = menuScope?.querySelector('a[href*="/user/profile.php?id="], a[href*="/user/view.php?id="]') ||
      document.querySelector('.navbar a[href*="/user/profile.php?id="], header a[href*="/user/profile.php?id="]');
    let userId = null;
    if (profileLink) { try { userId = new URL(profileLink.getAttribute('href'), location.href).searchParams.get('id'); } catch {} }
    if (!userId) userId = document.querySelector('[data-userid]')?.getAttribute('data-userid') || null;
    const menu = document.querySelector('#user-menu-toggle, .usermenu, [data-region="user-menu"]') || menuScope;
    const nameNodes = [menu?.querySelector('.usertext'), menu?.querySelector('.userfullname'), menu?.querySelector('.user-fullname'), menu?.querySelector('img.userpicture'), profileLink, menu];
    const ignore = /^(user menu|profile|profile picture|logout|log out|dashboard|grades|calendar|messages|notifications|edit profile|preferences|view profile)$/i;
    let fullName = null;
    for (const node of nameNodes) {
      if (!node) continue;
      const text = clean(node.getAttribute?.('alt') || node.getAttribute?.('aria-label') || node.innerText || node.textContent).replace(/^picture of\s+/i, '').trim();
      if (text && text.length <= 80 && !ignore.test(text)) { fullName = text; break; }
    }
    return userId || fullName ? { userId: userId ? String(userId) : null, fullName: fullName || null } : null;
  };
  const titleNode = document.querySelector('#page-header h1, h1.h2, h1');
  const assignmentId = new URL(location.href).searchParams.get('id');
  const isAssignment = /\/mod\/assign\/view\.php/i.test(location.pathname) && !!assignmentId;
  const getRowValue = labels => {
    for (const row of document.querySelectorAll('tr')) {
      const label = clean(row.querySelector('th, .cell.c0, td:first-child')?.innerText || row.querySelector('th, .cell.c0, td:first-child')?.textContent).toLowerCase().replace(/:$/, '');
      if (!labels.some(x => label === x || label.includes(x))) continue;
      const value = row.querySelector('td:last-child, .cell.c1:last-child') || row;
      return { row, value };
    }
    return null;
  };
  const dueField = getRowValue(['due date', 'due']);
  let dueNode = dueField?.value || null;
  if (!dueNode) {
    const blocks = [...document.querySelectorAll('.activity-dates, .activitydates, [data-region="activity-dates"]')];
    dueNode = blocks.map(block => [...block.querySelectorAll('*')].find(el => /^due(?:\s+date)?\s*:/i.test(clean(el.textContent)))).find(Boolean) || blocks.find(block => /\bdue(?:\s+date)?\s*:/i.test(clean(block.textContent))) || null;
  }
  let dueAt = null, dueDateText = null, dueDiagnostic = 'No explicit due-date field was found.';
  if (dueNode) {
    const rawDueText = clean(dueNode.innerText || dueNode.textContent);
    dueDateText = rawDueText.replace(/^due(?:\s+date)?\s*:\s*/i, '') || null;
    if (!/^due(?:\s+date)?\s*:/i.test(rawDueText)) { const match=rawDueText.match(/\bdue(?:\s+date)?\s*:\s*(.+?)(?=\s+(?:opens?|opened|cut-off date|available until):|$)/i); if(match) dueDateText=match[1].trim(); }
    // Prefer LMS's machine timestamp. If absent, parse its displayed date in the configured LMS timezone.
    const dueIsExplicit = !!dueField || /^due(?:\s+date)?\s*:/i.test(rawDueText);
    const machine = dueIsExplicit ? (dueNode.matches?.('time[datetime], [data-timestamp], [data-date]') ? dueNode : dueNode.querySelector('time[datetime], [data-timestamp], [data-date]') || dueNode.closest('time[datetime], [data-timestamp], [data-date]')) : null;
    let candidate = machine?.getAttribute('datetime') || machine?.getAttribute('data-timestamp') || machine?.getAttribute('data-date');
    if (candidate) {
      dueAt = globalThis.LmsDates?.parse(candidate) || null;
    }
    if (!dueAt && dueDateText) dueAt = globalThis.LmsDates?.parse(dueDateText) || null;
    if (dueAt) dueDiagnostic = null;
    if (!dueAt) dueDiagnostic = 'LMS displayed a due date without a timezone-qualified absolute value.';
  }
  const statusValue = key => {
    const found = getRowValue([key]);
    return found ? clean(found.value.innerText || found.value.textContent) : null;
  };
  const pageData = {
    url: canonical(location.href), pageTitle: clean(document.title), title: clean(titleNode?.innerText || titleNode?.textContent),
    courseName, courseCode, courseUrl, assignmentId, isAssignment, dueAt, dueDateText, account: accountFromPage(),
    dueDiagnostic, submissionStatus: statusValue('submission status'), gradingStatus: statusValue('grading status'),
    links, signedOut: !!document.querySelector('form#login, form#loginform, input[name="username"]') || /\/login\//i.test(location.pathname),
    pageError: /\/my\/|\/course\//i.test(location.pathname) && /exception|error occurred/i.test(document.body?.innerText || '')
  };
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'MTA_GET_PAGE') sendResponse(pageData);
    return true;
  });
})();
