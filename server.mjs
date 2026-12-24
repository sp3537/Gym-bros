import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const env = process.env;
const production = env.NODE_ENV === 'production';
const host = env.HOST || '127.0.0.1';
const port = Number(env.PORT || 3000);
const origin = env.APP_ORIGIN || (env.RENDER === 'true' && env.RENDER_EXTERNAL_URL) || 'http://localhost:' + port;
const zone = env.TIME_ZONE || 'America/New_York';
const goal = Number(env.WEEKLY_GOAL || 3);
const directory = resolve(env.DATA_DIR || './data');
if (!Number.isInteger(goal) || goal < 1 || goal > 7) throw new Error('WEEKLY_GOAL must be 1–7');
if (new URL(origin).origin !== origin || (production && !origin.startsWith('https://'))) {
  throw new Error('APP_ORIGIN must be an origin without a trailing slash, and use HTTPS in production');
}
const defaults = new Map([
  [1, ['Shlok', 'shlok1']],
  [2, ['Ansh', 'ansh1']],
  [3, ['Vansh', 'vansh1']]
]);
const accountIds = new Set(defaults.keys());
for (const key of Object.keys(env)) {
  const match = /^FRIEND_([1-9][0-9]{0,2})_(?:NAME|CHECKIN_CODE)$/.exec(key);
  if (match) accountIds.add(Number(match[1]));
}
const checkinCodes = new Set();
const users = [...accountIds].sort((a, b) => a - b).map(id => {
  const [defaultName, defaultCheckinCode] = defaults.get(id) || [];
  const prefix = 'FRIEND_' + id + '_';
  const checkinCode = env[prefix + 'CHECKIN_CODE'] || defaultCheckinCode || '';
  if (checkinCode && checkinCodes.has(checkinCode)) throw new Error(prefix + 'CHECKIN_CODE must be unique');
  if (checkinCode) checkinCodes.add(checkinCode);
  if (!checkinCode) throw new Error(prefix + 'CHECKIN_CODE must be set');
  return { id, name: env[prefix + 'NAME']?.trim() || defaultName || `Member ${id}`, checkinCode };
});

const db = new DatabaseSync(resolve(directory, 'gym.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS attendance (
    user_id INTEGER, day TEXT, status TEXT, PRIMARY KEY (user_id, day)
  );
`);
const sql = statement => db.prepare(statement);
if (!sql('PRAGMA table_info(attendance)').all().some(column => column.name === 'arrival')) {
  db.exec('ALTER TABLE attendance ADD COLUMN arrival TEXT');
}
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const today = () => dayFormat.format(new Date());
function shift(day, days) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function monday(day) {
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
  return shift(day, -((weekday + 6) % 7));
}
function validDay(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && shift(day, 0) === day;
}
function dashboard(start, currentDay) {
  const days = Array.from({ length: 7 }, (_, i) => shift(start, i));
  return {
    today: currentDay, start, goal, zone,
    friends: users.map(friend => {
      const history = sql('SELECT day, status, arrival FROM attendance WHERE user_id = ? ORDER BY day').all(friend.id);
      const arrivals = new Map(history.map(row => [row.day, row.arrival]));
      const byDay = new Map(history.map(row => [row.day, row.status]));
      let longest = 0;
      let run = 0;
      let previous = '';
      for (const { day, status } of history) {
        if (status !== 'went') continue;
        run = previous && shift(previous, 1) === day ? run + 1 : 1;
        longest = Math.max(longest, run);
        previous = day;
      }
      let cursor = byDay.get(currentDay) === 'went' || byDay.get(currentDay) === 'skipped' ? currentDay : shift(currentDay, -1);
      let streak = 0;
      while (byDay.get(cursor) === 'went') {
        streak++;
        cursor = shift(cursor, -1);
      }
      return { id: friend.id, name: friend.name, streak, longest, days: days.map(day => ({
        day, arrival: arrivals.get(day) || null, status: byDay.get(day) === 'went' ? 'went' : 'pending'
      })) };
    })
  };
}
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
async function body(req, limit) {
  if (Number(req.headers['content-length']) > limit) fail(413, 'File or request is too large');
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) fail(413, 'File or request is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function jsonBody(req) {
  const bytes = await body(req, 4096);
  try { return JSON.parse(bytes); } catch { fail(400, 'Invalid request'); }
}
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}
const assets = new Map(await Promise.all([
  ['/', 'index.html', 'text/html'], ['/style.css', 'style.css', 'text/css'],
  ['/app.js', 'app.js', 'text/javascript']
].map(async ([route, name, type]) => [route, { type, content: await readFile(new URL('./public/' + name, import.meta.url)) }])));
createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const { pathname, searchParams } = new URL(req.url, origin);
    if (req.method === 'GET' && assets.has(pathname)) {
      const asset = assets.get(pathname);
      return res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' }).end(asset.content);
    }
    // Simple per-member codes support one-way check-ins from phone automations.
    if (req.method === 'POST' && pathname === '/api/check-in') {
      const input = await jsonBody(req);
      const member = users.find(person => person.checkinCode && input?.code === person.checkinCode);
      if (!member) fail(401, 'Check-in code not recognized');
      const now = new Date();
      const day = dayFormat.format(now);
      const saved = sql(`INSERT INTO attendance (user_id, day, status, arrival) VALUES (?, ?, 'went', ?)
        ON CONFLICT(user_id, day) DO UPDATE SET status = 'went', arrival = excluded.arrival
        WHERE attendance.arrival IS NULL`).run(member.id, day, now.toISOString());
      return json(res, 200, { message: saved.changes ? 'Checked in' : 'Already checked in', day });
    }
    const currentDay = today();
    const currentWeek = monday(currentDay);
    if (req.method === 'GET' && pathname === '/api/dashboard') {
      const start = searchParams.get('week') || currentWeek;
      if (!validDay(start) || start !== monday(start) || start > currentWeek) fail(400, 'Choose a valid week');
      return json(res, 200, dashboard(start, currentDay));
    }
    fail(404, 'Page not found');
  } catch (error) {
    if (!error.status) console.error(error.message);
    if (res.headersSent) return res.destroy();
    json(res, error.status || 500, { error: error.status ? error.message : 'The server could not complete that action. Try again shortly.' });
  }
}).listen(port, host, () => console.log('Gym Duo at ' + origin));
