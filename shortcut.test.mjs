import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

test('simple one-way check-in codes and first arrival time per Eastern day', async t => {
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
  const check = code => request('check-in', {}, {code});
  const dashboard = () => request('dashboard', {cookie:friend}).then(r => r.json());
  assert.equal((await request('dashboard')).status, 401);
  assert.equal((await check('wrong')).status, 401);
  const before = await dashboard();
  const day = before.today;
  const entry = (model, index = 0) => model.friends[index].days.find(d => d.day === day);
  assert.equal(entry(before).status, 'pending');
  const responses = await Promise.all([check('shlok1'), check('shlok1')]);
  const messages = await Promise.all(responses.map(async r => (await r.json()).message));
  assert.deepEqual(messages.sort(), ['Already checked in', 'Checked in']);
  const after = await dashboard();
  assert.equal(entry(after).status, 'went');
  assert.equal(entry(after, 1).arrival, null);
  const stamp = entry(after).arrival;
  assert.equal(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(new Date(stamp)), day);
  await check('shlok1');
  assert.equal(entry(await dashboard()).arrival, stamp);
  assert.equal((await request('attendance?day=' + day, {cookie,origin}, {status:'pending'})).status, 404);
  assert.equal(entry(await dashboard()).status, 'went');
});
