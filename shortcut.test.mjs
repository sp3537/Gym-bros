import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

test('private, revocable arrival and first check-in per Eastern day', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gym-test-'));
  const db = new DatabaseSync(join(dir, 'gym.sqlite'));
  db.exec('CREATE TABLE attendance(user_id INTEGER, day TEXT, status TEXT, PRIMARY KEY(user_id,day))');
  db.close();
  const port = 32000 + process.pid % 10000;
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server.mjs'], {
    env: { PORT: String(port), DATA_DIR: dir, TIME_ZONE: 'America/New_York' }
  });
  t.after(async () => {
    if (child.kill()) await once(child, 'exit');
    await rm(dir, { recursive: true });
  });
  await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => {throw Error('Startup failed')})]);
  const request = (path, headers = {}, data) => fetch(origin + '/api/' + path, {
    headers, method: data ? 'POST' : 'GET', body: JSON.stringify(data)
  });
  async function login(username) {
    const response = await request('login', {origin}, {username, password: username + '-local-demo'});
    return response.headers.get('set-cookie').split(';')[0];
  }
  const cookie = await login('shlok');
  const friend = await login('ansh');
  const manage = action => request('shortcut', {cookie, origin}, {action}).then(r => r.json());
  const check = (token, suffix = '') => request('check-in' + suffix, {authorization:'Bearer ' + token}, {});
  const dashboard = () => request('dashboard', {cookie:friend}).then(r => r.json());
  assert.equal((await request('dashboard')).status, 401);
  assert.equal((await request('shortcut', {origin}, {action:'create'})).status, 401);
  assert.equal((await request('shortcut', {cookie}, {action:'create'})).status, 403);
  assert.equal((await request('check-in', {cookie}, {})).status, 401);
  const old = (await manage('create')).token;
  const {token} = await manage('create');
  assert.equal((await check(old)).status, 401);
  assert.equal((await check(token, '/test')).status, 200);
  const before = await dashboard();
  const day = before.today;
  const entry = (model, index = 0) => model.friends[index].days.find(d => d.day === day);
  assert.equal(entry(before).status, 'pending');
  const responses = await Promise.all([check(token), check(token)]);
  const messages = await Promise.all(responses.map(async r => (await r.json()).message));
  assert.deepEqual(messages.sort(), ['Already checked in', 'Checked in']);
  const after = await dashboard();
  assert.equal(entry(after).status, 'went');
  assert.equal(entry(after, 1).arrival, null);
  const stamp = entry(after).arrival;
  assert.equal(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(new Date(stamp)), day);
  await check(token);
  assert.equal(entry(await dashboard()).arrival, stamp);
  await manage('revoke');
  assert.equal((await check(token)).status, 401);
  await request('attendance?day=' + day, {cookie,origin}, {status:'pending'});
  assert.equal(entry(await dashboard()).arrival, null);
});
