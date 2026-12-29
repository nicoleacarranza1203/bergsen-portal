/**
 * Sends the Bergsen Portal's task alerts from the Google account that deploys this script.
 *
 * Setup:
 * 1. Signed in to the Google account that should send the alerts, open https://script.google.com and choose New project.
 * 2. Replace everything in the editor with this file, then save.
 * 3. Choose Deploy > New deployment > Web app. Set "Execute as" to Me and "Who has access" to Anyone, then Deploy and allow access.
 * 4. Copy the web app URL into the Portal under Settings > Email alerts, and press Send test.
 */

// The web app's URL is not secret, so it only ever writes to these addresses and only in this format.
const ALLOWED_DOMAIN = 'bergsen.com';
const PORTAL_URL = 'https://nicoleacarranza1203.github.io/bergsen-portal/';
const MAX_RECIPIENTS = 25;

function doPost(e) {
  try {
    const task = JSON.parse(e.postData.contents);
    const to = [...new Set((task.to || []).map(a => String(a).trim().toLowerCase()))];
    if (!to.length) throw new Error('No recipients');
    if (to.length > MAX_RECIPIENTS) throw new Error('Too many recipients');
    const bad = to.filter(a => !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(a) || a.split('@')[1] !== ALLOWED_DOMAIN);
    if (bad.length) throw new Error('Only @' + ALLOWED_DOMAIN + ' addresses are allowed: ' + bad.join(', '));

    const clean = (v, max) => String(v || '').replace(/[\r\n]+/g, ' ').slice(0, max);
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

function reply(result) {
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
