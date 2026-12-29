/**
 * Sends the Bergsen Portal's task alerts and reminders from the Google account that owns this script.
 *
 * First-time setup:
 * 1. Signed in to the Google account that should send the emails, open https://script.google.com and choose New project.
 * 2. Replace everything in the editor with this file, then save.
 * 3. Choose Deploy > New deployment > Web app. Set "Execute as" to Me and "Who has access" to Anyone, then Deploy and allow access.
 * 4. Copy the web app URL into the Portal under Settings > Email alerts, and press Send test.
 * 5. Open Project Settings (the gear on the left). Under Script Properties add PORTAL_PASSWORD with the Portal's team password.
 * 6. Back in the editor, pick setupReminders in the function list at the top, press Run, and allow access.
 *
 * Already set up? Do steps 2, 5 and 6 only. The web app URL stays the same.
 * When the team password changes, change PORTAL_PASSWORD too.
 *
 * Reminder hours are set in the Portal under Settings > Email alerts.
 */

// The web app's URL is not secret, so it only ever writes to these addresses and only in this format.
const ALLOWED_DOMAIN = 'bergsen.com';
const PORTAL_URL = 'https://nicoleacarranza1203.github.io/bergsen-portal/';
const MAX_RECIPIENTS = 25;
const TIME_ZONE = 'America/Los_Angeles'; // reminder hours are in this time zone
const REMINDER_MINUTES = 30;
const RESERVED_EMAILS = 25; // reminders stop when this few of the day's emails are left, so new-task alerts still go out
const FIRESTORE = 'https://firestore.googleapis.com/v1/projects/bergsen-portal/databases/(default)/documents';
// The Portal's public web key and shared account, the same as in index.html
const API_KEY = 'AIzaSyDdSa9Qw290Dc1vmwziRRwmJCc3c5yg5ns';
const TEAM_EMAIL = 'portal-team@bergsen.com';

function doPost(e) {
  try {
    const task = JSON.parse(e.postData.contents);
    const to = [...new Set((task.to || []).map(a => String(a).trim().toLowerCase()))];
    if (!to.length) throw new Error('No recipients');
    if (to.length > MAX_RECIPIENTS) throw new Error('Too many recipients');
    const bad = to.filter(a => !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(a) || a.split('@')[1] !== ALLOWED_DOMAIN);
    if (bad.length) throw new Error('Only @' + ALLOWED_DOMAIN + ' addresses are allowed: ' + bad.join(', '));

    const title = clean(task.title, 150);
    const so = clean(task.so, 40);
    const details = [
      'Task: ' + title,
      so && 'SO #: ' + so,
      task.customer && 'Customer: ' + clean(task.customer, 100),
      task.dueDate && 'Due: ' + clean(task.dueDate, 20),
      task.from && 'From: ' + clean(task.from, 40),
      task.group && 'Sent to: ' + clean(task.group, 100),
      task.description && 'Details: ' + clean(task.description, 1000),
    ].filter(Boolean).join('\n');
    const body = 'You have a new task in the Bergsen Portal.\n\n' + details + '\n\nOpen the Portal and go to Tasks: ' + PORTAL_URL;

    MailApp.sendEmail({ to: to.join(','), subject: 'Portal task: ' + title + (so ? ' (SO ' + so + ')' : ''), body: body, name: 'Bergsen Portal' });
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: String(err.message || err) });
  }
}

function clean(v, max) {
  return String(v || '').replace(/[\r\n]+/g, ' ').slice(0, max);
}

/** Run once by hand to start the reminders. Running it again is safe. */
function setupReminders() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'sendReminders')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sendReminders').timeBased().everyMinutes(REMINDER_MINUTES).create();
  sendReminders();
}

/** Sends each person one email listing the open tasks assigned to them. */
function sendReminders() {
  const now = new Date();
  const token = signIn();
  const settings = readFields(fetchJson(FIRESTORE + '/settings/config?mask.fieldPaths=sps&mask.fieldPaths=reminders', token).fields);
  const hours = Object.assign({ on: true, start: '08:00', end: '17:00' }, settings.reminders);
  const day = Number(Utilities.formatDate(now, TIME_ZONE, 'u')); // 1 = Monday
  const time = Utilities.formatDate(now, TIME_ZONE, 'HH:mm');
  if (!hours.on || day > 5 || time < hours.start || time >= hours.end) return;

  const rows = fetchJson(FIRESTORE + ':runQuery', token, {
    structuredQuery: {
      from: [{ collectionId: 'tasks' }],
      where: { fieldFilter: { field: { fieldPath: 'complete' }, op: 'EQUAL', value: { booleanValue: false } } },
    },
  });
  const tasks = rows.filter(r => r.document).map(r => readFields(r.document.fields))
    .filter(t => now.getTime() - (t.added || 0) >= REMINDER_MINUTES * 60 * 1000)
    .sort((a, b) => (a.dueDate || '9999') < (b.dueDate || '9999') ? -1 : 1);

  const today = Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd');
  (settings.sps || []).forEach(person => {
    const email = String(person.email || '').trim().toLowerCase();
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(email) || email.split('@')[1] !== ALLOWED_DOMAIN) return;
    // Tasks made before groups existed only have assignedTo
    const mine = tasks.filter(t => (t.assignees || [t.assignedTo]).includes(person.init));
    if (!mine.length) return;
    if (MailApp.getRemainingDailyQuota() <= RESERVED_EMAILS) {
      console.warn('Daily email limit is close, so no reminder went to ' + person.init);
      return;
    }
    const lines = mine.slice(0, 30).map(t => '- ' + [
      clean(t.title, 150),
      t.so && 'SO ' + clean(t.so, 40),
      t.customer && clean(t.customer, 100),
      t.dueDate && (t.dueDate < today ? 'OVERDUE, was due ' : 'due ') + clean(t.dueDate, 20),
    ].filter(Boolean).join(' | '));
    if (mine.length > lines.length) lines.push('- and ' + (mine.length - lines.length) + ' more');
    const count = mine.length + ' open task' + (mine.length > 1 ? 's' : '');
    try {
      MailApp.sendEmail({
        to: email,
        subject: 'Reminder: ' + count + ' in the Bergsen Portal',
        body: 'You have ' + count + ':\n\n' + lines.join('\n') + '\n\nReminders stop when a task is marked complete. Open the Portal and go to Tasks: ' + PORTAL_URL,
        name: 'Bergsen Portal',
      });
    } catch (err) {
      console.error('Reminder to ' + person.init + ' failed: ' + err);
    }
  });
}

/** Signs in to the Portal's database, which only answers the team account. */
function signIn() {
  const password = PropertiesService.getScriptProperties().getProperty('PORTAL_PASSWORD');
  if (!password) throw new Error('Add PORTAL_PASSWORD under Project Settings > Script Properties.');
  const res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + API_KEY, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ email: TEAM_EMAIL, password: password, returnSecureToken: true }),
  });
  const body = JSON.parse(res.getContentText());
  if (!body.idToken) throw new Error('The Portal did not accept PORTAL_PASSWORD: ' + (body.error && body.error.message));
  return body.idToken;
}

function fetchJson(url, token, body) {
  const options = { headers: { Authorization: 'Bearer ' + token } };
  if (body) Object.assign(options, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body) });
  return JSON.parse(UrlFetchApp.fetch(url, options).getContentText());
}

/** Turns Firestore's typed values into plain ones. */
function readFields(fields) {
  const read = v => 'arrayValue' in v ? (v.arrayValue.values || []).map(read)
    : 'mapValue' in v ? readFields(v.mapValue.fields)
    : 'integerValue' in v ? Number(v.integerValue)
    : 'nullValue' in v ? null
    : Object.values(v)[0];
  return Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, read(v)]));
}

function reply(result) {
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
