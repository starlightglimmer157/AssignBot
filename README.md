# ASSIGN-BOT

A local-only Chrome Manifest V3 extension for `https://lmsug25.iiitkottayam.ac.in/`. It reads student-accessible pages and stores discovered assignments in `chrome.storage.local`. It does not submit work or change LMS data. The extension and toolbar use the ASSIGN-BOT name and a custom darker purple clock icon.

## Load it in Chrome

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select this project folder (the folder containing `manifest.json`).
3. Sign in to LMS in a normal Chrome tab, then open the extension and press **Refresh**.
4. Keep Chrome running for periodic scans and reminders. The periodic authenticated scan starts from the student's `/my/` page and follows discovered course and assignment links. If fetching `/my/` fails, open the relevant LMS pages in tabs and scan again.

After updating an existing install, press **Reload** on the extension's details card and then **Refresh** once. The first scan detects the signed-in account and attaches matching saved assignments to it.

## Data and behavior

- Assignments are keyed by LMS assignment ID where available; URLs are canonicalized without deleting query parameters.
- Scanning follows course links, assignment links and course/dashboard pagination links, with a bounded crawl. Individual failed pages are recorded in scan diagnostics.
- The extension extracts submission and grading rows and recognizes an assignment as completed when its submission status indicates it was submitted. Completed items remain visible but do not receive reminders. Dismiss hides a saved item locally.
- The popup defaults to the semester window published by the project maintainer in `semester-config.json`. Change the dates under **Semester & reminder settings** to create a personal override; the popup shows whether the active dates are the **Admin default** or a **Custom override**, and **Reset to Admin Default** removes the override. Assignments outside the effective date range are excluded from scan results and reminders. To scope an assignment to a semester, its LMS due date must be extractable.
- Pending work is only shown as **Overdue** while its semester is still running. Once the configured semester end date has passed, unfinished work from that semester is labelled **Semester ended** instead, and it no longer produces countdowns, reminders, or the urgent badge. Work whose deadline falls in a later semester (for example a custom assignment) keeps its normal status.
- Each scan records the LMS account that is currently signed in, and every assignment is stored against that account. Signing in as another account and opening the extension (or pressing **Refresh**) shows only that account's assignments; other accounts' saved work is kept separately and is not mixed in. If two accounts can both see the same LMS assignment, each account keeps its own copy. Open tabs from a previous account are ignored when they do not match the freshly detected session. The popup header shows the detected account name, and the first time an account is seen its assignments are fetched automatically. The first scan after upgrading also attaches previously saved items to the matching account, and custom assignments saved before the upgrade are attached to the first account detected.
- Deadlines are extracted from the explicit due-date row or LMS activity-dates block. Text such as “3 days remaining” is never parsed as a date. A due date is displayed as LMS provides it; countdowns are calculated only when the page provides an epoch or timezone-qualified timestamp. If it provides only date text, the countdown is unavailable rather than guessed.
- Assignments linked directly from the student's LMS dashboard are included in the semester view even if LMS omits a parseable due date. This prevents dashboard-listed work from disappearing due to missing deadline metadata.
- The **Pending / Completed** view switch keeps completed work separate. Completed ranges use the time the extension first detected the submitted status; LMS's submitted timestamp is not consistently available in the scanned markup.
- Use **Add custom assignment** to track work not listed on LMS. Select or type a subject, enter an assignment name and deadline, and optionally add a description. Custom assignments are stored locally, receive the same deadline reminders, and can be marked completed manually.
- Reminder defaults are 5 days, 3 days, 2 days, and 1 day before the deadline. New-assignment alerts are suppressed on the first successful scan; deadline-change alerts and reminders are deduplicated using local notification history.
- Automatic checks run about every 30 minutes while Chrome is open, even when the LMS tab is closed, by fetching LMS pages with the existing authenticated browser session. Chrome alarms are approximate; they cannot run while Chrome is completely closed. Checks can fail after LMS sign-out/session expiry.
- Reminder popups are scheduled for 5 days, 3 days, 2 days, and 1 day before the due date. During the final 24 hours, a persistent `!` appears on the extension toolbar icon and the assignment card instead of sending continuous notifications.
- Newly found assignments generate a desktop notification on the next successful scan after the baseline scan. Polling is approximately every 30 minutes while Chrome is open; it is not instant and does not operate while Chrome is closed.
- LMS timezone defaults to Asia/Kolkata and is configurable under settings. The extension uses explicit LMS timestamps when present; otherwise it interprets displayed LMS date/time using the selected timezone. Date-only text without a time does not produce an exact countdown.
- Deadline reminders are set for 5 days, 3 days, 2 days, and 1 day before the due time. At 24 hours remaining, the extension also puts an `!` on its toolbar icon and on the assignment card; that marker remains visible without repeating popups. Chrome notification popups are sent at each enabled reminder interval.
- The LMS timezone selector defaults to Asia/Kolkata and is used to interpret displayed LMS dates when no explicit epoch/offset value is available. Set it to the timezone configured in your LMS profile.

## Permissions

- `storage`: locally persist assignments, scan status, preferences and notification history.
- `alarms`: periodic scans and deadline reminders.
- `notifications`: show local alerts.
- `offscreen`: parse fetched page HTML with the browser's DOM parser in a hidden extension document.
- Host permission is limited to the IIIT Kottayam LMS origin for authorized page retrieval, plus `https://raw.githubusercontent.com/*` for downloading the plain-JSON semester configuration. Open LMS tabs are read through the content script under the same LMS host permission. The remote response is treated strictly as data: it is JSON-parsed and validated, never evaluated as code.

## Admin: Updating Semester Dates for All Users

Edit `semester-config.json` in the repository root and commit it to `main`:

```json
{
  "semesterName": "Fall 2026",
  "semesterStart": "2026-07-20",
  "semesterEnd": "2026-11-11",
  "timezone": "Asia/Kolkata",
  "updatedAt": "2026-12-02"
}
```

The extension downloads that file from `https://raw.githubusercontent.com/starlightglimmer157/assign-bot/main/semester-config.json`. It refreshes on install, on browser startup, every 12 hours, and when the popup opens if the cached copy is older than 6 hours. A valid update reaches every install automatically within about 12 hours; users do not need to reinstall or press anything.

Rules:

- `semesterStart` and `semesterEnd` must be real `YYYY-MM-DD` dates, with the start on or before the end.
- `timezone` must be a valid IANA zone such as `Asia/Kolkata`.
- `semesterName` and `updatedAt` are optional metadata; `updatedAt` must also be `YYYY-MM-DD` when present.
- If the file is missing, offline, or invalid, the extension keeps the last valid configuration and otherwise falls back to the bundled defaults. Nothing breaks and no error is shown.
- A user who saves their own dates keeps a **Custom override**. Admin updates never overwrite it. **Reset to Admin Default** in the popup clears the override and resumes following the published file.

Precedence is always: user override → fetched admin configuration → bundled defaults.

## Debugging

Open `chrome://extensions`, find the extension, and use its **service worker** link to inspect background errors. The extension popup reports the latest scan failure and a count of page diagnostics. Inspect the LMS page normally in Chrome; never copy credentials, cookies or session tokens into debugging reports. After changing extension files, use **Reload** on the extension details card.

## Current markup uncertainty

The extension has not been run against an authenticated LMS session during development. The extractor checks semantic due-date rows and LMS's activity-dates block. It can calculate a countdown from an absolute timestamp or from a displayed date and time using the selected LMS timezone. A date without a time remains undated for countdown purposes. To confirm the live selector, provide the HTML for the due-date row and its enclosing table, including any `<time>`/`data-*` attributes; redact names and private submission content. Do not provide credentials or cookies.

The popup title uses the bundled **Black Ops One** font downloaded from Google Fonts. Its SIL Open Font License is included at `fonts/OFL.txt`.

## Validation performed

The extension has not been run against an authenticated LMS session. No live Chrome load or scan was performed. Local checks covered JavaScript syntax, manifest/resource references, a mocked LMS scan for two accounts, a rendered popup fixture, strict admin-config validation, offline fallback, and override precedence/reset behavior.
