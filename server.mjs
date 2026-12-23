import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { mode, proofStorage } from './storage.mjs';

const env = process.env;
const production = env.NODE_ENV === 'production';
const host = env.HOST || '127.0.0.1';
const port = Number(env.PORT || 3000);
const origin = env.APP_ORIGIN || (env.RENDER === 'true' && env.RENDER_EXTERNAL_URL) || 'http://localhost:' + port;
const zone = env.TIME_ZONE || 'America/New_York';
const goal = Number(env.WEEKLY_GOAL || 3);
const directory = resolve(env.DATA_DIR || './data');
const demo = !production && mode === 'local' && ['localhost', '127.0.0.1', '::1'].includes(host);
if (!Number.isInteger(goal) || goal < 1 || goal > 7) throw new Error('WEEKLY_GOAL must be 1–7');
if (new URL(origin).origin !== origin || (production && !origin.startsWith('https://'))) {
  throw new Error('APP_ORIGIN must be an origin without a trailing slash, and use HTTPS in production');
}
const defaults = new Map([
  [1, ['Shlok', 'shlok', 'shlok-local-demo']],
  [2, ['Ansh', 'ansh', 'ansh-local-demo']],
  [3, ['Vansh', 'vansh', 'vansh-local-demo']]
]);
const accountIds = new Set(defaults.keys());
for (const key of Object.keys(env)) {
  const match = /^FRIEND_([1-9][0-9]{0,2})_(?:NAME|USER|PASSWORD)$/.exec(key);
  if (match) accountIds.add(Number(match[1]));
}
const usernames = new Set();
const users = [...accountIds].sort((a, b) => a - b).map(id => {
  const [defaultName, defaultUser, sample] = defaults.get(id) || [];
  const prefix = 'FRIEND_' + id + '_';
  const username = (env[prefix + 'USER'] || defaultUser || '').trim().toLowerCase();
  const password = env[prefix + 'PASSWORD'] || (demo ? sample : '') || '';
  if (!username || usernames.has(username)) throw new Error(prefix + 'USER must be a unique username');
  if (!password) throw new Error(prefix + 'PASSWORD must be set');
  usernames.add(username);
  const salt = randomBytes(16);
  return { id, name: env[prefix + 'NAME']?.trim() || defaultName || username, username,
    salt, hash: scryptSync(password, salt, 64), sample: demo && !env[prefix + 'PASSWORD'] ? sample : null };
});

await mkdir(resolve(directory, 'videos'), { recursive: true, mode: 0o700 });
const storage = proofStorage(resolve(directory, 'videos'));
const db = new DatabaseSync(resolve(directory, 'gym.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS attendance (
    user_id INTEGER, day TEXT, status TEXT, PRIMARY KEY (user_id, day)
  );
  CREATE TABLE IF NOT EXISTS shortcut_keys (
    user_id INTEGER PRIMARY KEY, username TEXT NOT NULL, digest TEXT UNIQUE NOT NULL
  );
  CREATE TABLE IF NOT EXISTS proof (
    user_id INTEGER, day TEXT, name TEXT UNIQUE, mime TEXT, backend TEXT,
    ready INTEGER DEFAULT 0, PRIMARY KEY (user_id, day)
  );
`);
const sql = statement => db.prepare(statement);
if (!sql('PRAGMA table_info(attendance)').all().some(column => column.name === 'arrival')) {
  db.exec('ALTER TABLE attendance ADD COLUMN arrival TEXT');
}
const digest = token => createHash('sha256').update(token).digest('hex');
const sessions = new Map();
const attempts = new Map();
const activeProofChanges = new Set();
const maxVideo = 25 * 1024 * 1024;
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
const statuses = ['went', 'skipped', 'pending'];
const types = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
let cleaning = false;
async function cleanProof() {
  if (cleaning) return;
  cleaning = true;
  try {
    for (const proof of sql('SELECT * FROM proof WHERE day < ? OR ready = 0').all(monday(today()))) {
      if (activeProofChanges.has(proof.name)) continue;
      try {
        await storage.remove(proof);
        sql('DELETE FROM proof WHERE name = ?').run(proof.name);
      } catch (error) {
        console.error('Proof cleanup will retry:', error.message);
      }
    }
  } finally {
    cleaning = false;
  }
}
const cleanupTick = () => {
  void cleanProof().catch(error => console.error('Cleanup failed:', error.message));
  for (const [id, session] of sessions) if (session.expires <= Date.now()) sessions.delete(id);
  for (const [ip, attempt] of attempts) if (attempt.until <= Date.now()) attempts.delete(ip);
};
cleanupTick();
setInterval(cleanupTick, 60000).unref();

function dashboard(user, start, currentDay) {
  const days = Array.from({ length: 7 }, (_, i) => shift(start, i));
  const proofDays = new Set(sql('SELECT user_id || day AS key FROM proof WHERE ready = 1 AND day >= ?').all(monday(currentDay)).map(row => row.key));
  return {
    userId: user.id, today: currentDay, start, goal, zone, mode,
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
        day, arrival: arrivals.get(day) || null, status: byDay.get(day) || 'pending', proof: proofDays.has(String(friend.id) + day)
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
const cookie = value => 'gym_session=' + value + '; Path=/; HttpOnly; SameSite=Strict'
  + (origin.startsWith('https:') ? '; Secure' : '');
let uploading = false;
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
    // Only these bearer-only routes accept non-browser requests without Origin.
    if (req.method === 'POST' && ['/api/check-in', '/api/check-in/test'].includes(pathname)) {
      if (searchParams.size) fail(400, 'Use the Authorization header only');
      const token = /^Bearer ([a-f0-9]{64})$/i.exec(req.headers.authorization || '')?.[1];
      if (!token) fail(401, 'Missing shortcut key');
      await body(req, 4096);
      const key = sql('SELECT user_id, username FROM shortcut_keys WHERE digest = ?').get(digest(token));
      if (!users.some(person => person.id === key?.user_id && person.username === key.username)) {
        fail(401, 'Invalid shortcut key');
      }
      if (pathname.endsWith('/test')) return json(res, 200, { message: 'Connected. No check-in saved.' });
      const now = new Date();
      const day = dayFormat.format(now);
      const saved = sql(`INSERT INTO attendance (user_id, day, status, arrival) VALUES (?, ?, 'went', ?)
        ON CONFLICT(user_id, day) DO UPDATE SET status = 'went', arrival = excluded.arrival
        WHERE attendance.arrival IS NULL`).run(key.user_id, day, now.toISOString());
      return json(res, 200, { message: saved.changes ? 'Checked in' : 'Already checked in', day });
    }
    if (req.method === 'POST' && req.headers.origin !== origin &&
        !(demo && req.headers.origin === 'http://127.0.0.1:' + port)) fail(403, 'Open the configured website address to continue');
    const sessionId = /(?:^|; )gym_session=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
    const session = sessions.get(sessionId);
    const user = session?.expires > Date.now() && users.find(person => person.id === session.id);
    if (req.method === 'GET' && pathname === '/api/session') {
      return json(res, 200, { signedIn: Boolean(user), demo: users.filter(person => person.sample).map(person => ({
        username: person.username, password: person.sample
      })) });
    }
    if (req.method === 'POST' && pathname === '/api/login') {
      const ip = req.socket.remoteAddress;
      const current = attempts.get(ip);
      if (current?.until > Date.now() && current.count >= 10) fail(429, 'Too many attempts. Try again in 15 minutes');
      const input = await jsonBody(req);
      const username = String(input?.username || '').trim().toLowerCase();
      const password = String(input?.password || '');
      const account = users.find(person => person.username === username);
      const candidate = account || users[0];
      const matches = timingSafeEqual(candidate.hash, scryptSync(password, candidate.salt, 64));
      if (!matches || !account) {
        const attempt = attempts.get(ip);
        attempts.set(ip, attempt?.until > Date.now() ? { ...attempt, count: attempt.count + 1 } :
          { count: 1, until: Date.now() + 900000 });
        fail(401, 'Check your username and password');
      }
      attempts.delete(ip);
      sessions.delete(sessionId);
      const id = randomBytes(32).toString('hex');
      sessions.set(id, { id: account.id, expires: Date.now() + 86400000 });
      res.setHeader('Set-Cookie', cookie(id) + '; Max-Age=86400');
      return json(res, 200, { ok: true });
    }
    if (!user) fail(401, 'Sign in to continue');
    if (req.method === 'POST' && pathname === '/api/logout') {
      sessions.delete(sessionId);
      res.setHeader('Set-Cookie', cookie('') + '; Max-Age=0');
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && pathname === '/api/shortcut') {
      const input = await jsonBody(req);
      if (input?.action === 'revoke') {
        sql('DELETE FROM shortcut_keys WHERE user_id = ?').run(user.id);
        return json(res, 200, { ok: true });
      }
      if (input?.action !== 'create') fail(400, 'Unknown action');
      const token = randomBytes(32).toString('hex');
      sql('INSERT OR REPLACE INTO shortcut_keys (user_id, username, digest) VALUES (?, ?, ?)')
        .run(user.id, user.username, digest(token));
      return json(res, 200, { token });
    }
    const currentDay = today();
    const currentWeek = monday(currentDay);
    if (req.method === 'GET' && pathname === '/api/dashboard') {
      const start = searchParams.get('week') || currentWeek;
      if (!validDay(start) || start !== monday(start) || start > currentWeek) fail(400, 'Choose a valid week');
      return json(res, 200, dashboard(user, start, currentDay));
    }
    const day = searchParams.get('day') || '';
    if (req.method === 'POST' && pathname === '/api/attendance') {
      if (!validDay(day) || day > currentDay) fail(400, 'Choose today or a past date');
      const input = await jsonBody(req);
      if (!statuses.includes(input?.status)) fail(400, 'Choose an attendance status');
      sql(`INSERT INTO attendance (user_id, day, status) VALUES (?, ?, ?)
        ON CONFLICT(user_id, day) DO UPDATE SET status = excluded.status,
        arrival = CASE WHEN excluded.status = 'went' THEN attendance.arrival END`)
        .run(user.id, day, input.status);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && pathname === '/api/proof') {
      if (!validDay(day) || day < currentWeek || day > currentDay) fail(400, 'Choose an elapsed day in the current week');
      const mime = req.headers['content-type'];
      if (!Object.hasOwn(types, mime)) fail(415, 'Choose an MP4, MOV, or WebM video');
      if (uploading) fail(409, 'Another video is uploading. Try again shortly');
      uploading = true;
      let name;
      try {
        const bytes = await body(req, maxVideo);
        if (!bytes.length) fail(400, 'Choose a nonempty video');
        const isWebM = bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
        const isMp4OrMov = ['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(bytes.toString('ascii', 4, 8));
        if (!(mime === 'video/webm' ? isWebM : isMp4OrMov)) fail(415, 'The contents do not match a supported video format');
        if (day < monday(today())) fail(400, 'This proof week has ended');
        const attendance = sql('SELECT status FROM attendance WHERE user_id = ? AND day = ?').get(user.id, day);
        if (attendance?.status !== 'went') fail(409, 'Mark Went before uploading proof');
        if (sql('SELECT name FROM proof WHERE user_id = ? AND day = ?').get(user.id, day)) fail(409, 'A proof already exists or is awaiting cleanup');
        name = user.id + '-' + day + '-' + randomUUID() + '.' + types[mime];
        sql('INSERT INTO proof (user_id, day, name, mime, backend) VALUES (?, ?, ?, ?, ?)').run(user.id, day, name, mime, mode);
        activeProofChanges.add(name);
        await storage.save(name, mime, bytes);
        sql('UPDATE proof SET ready = 1 WHERE name = ?').run(name);
        return json(res, 201, { ok: true });
      } finally {
        if (name) activeProofChanges.delete(name);
        uploading = false;
      }
    }
    if (req.method === 'POST' && pathname === '/api/proof/remove') {
      if (!validDay(day) || day < currentWeek || day > currentDay) fail(404, 'Proof is unavailable');
      const proof = sql('SELECT * FROM proof WHERE user_id = ? AND day = ? AND ready = 1').get(user.id, day);
      if (!proof) fail(404, 'No video to remove for this date');
      if (activeProofChanges.has(proof.name)) fail(409, 'This video is already being updated');
      activeProofChanges.add(proof.name);
      try {
        await storage.remove(proof);
        sql('DELETE FROM proof WHERE name = ?').run(proof.name);
        return json(res, 200, { ok: true });
      } finally {
        activeProofChanges.delete(proof.name);
      }
    }
    if (req.method === 'GET' && pathname === '/api/proof') {
      if (!validDay(day) || day < currentWeek || day > currentDay) fail(404, 'Proof is unavailable');
      const proof = sql('SELECT * FROM proof WHERE user_id = ? AND day = ? AND ready = 1').get(Number(searchParams.get('user')), day);
      if (!proof) fail(404, 'Proof is unavailable');
      return await storage.play(proof, req, res);
    }
    fail(404, 'Page not found');
  } catch (error) {
    if (!error.status) console.error(error.message);
    if (res.headersSent) return res.destroy();
    json(res, error.status || 500, { error: error.status ? error.message : 'The server could not complete that action. Try again shortly.' });
  }
}).listen(port, host, () => console.log('Gym Duo at ' + origin + ' · ' + mode + ' storage'));
