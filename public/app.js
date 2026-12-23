const $ = id => document.getElementById(id);
const dateInput = $('date');
const weekday = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' });
const short = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('en', { dateStyle: 'full', timeZone: 'UTC' });
const calendar = day => new Date(day + 'T00:00:00Z');
const statuses = { went: 'Went', skipped: 'Skipped', pending: 'Pending' };
const symbols = { went: '✓', skipped: '×', pending: '·' };
let model;
let week = '';
let selected = '';
let busy = false;

function shift(day, offset) {
  const value = calendar(day);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}
function monday(day) {
  return shift(day, -((calendar(day).getUTCDay() + 6) % 7));
}
function make(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}
async function api(path, options) {
  const response = await fetch('/api/' + path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request failed');
  return data;
}
const post = (path, data) => api(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
});
function notice(message = '', error = false) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  $('notice').classList.toggle('error', error);
}
async function action(callback) {
  if (busy) return;
  busy = true;
  notice();
  const focus = document.activeElement;
  if (focus instanceof HTMLButtonElement) focus.disabled = true;
  try {
    await callback();
  } catch (error) {
    notice(error.message, true);
  } finally {
    if (focus instanceof HTMLButtonElement) focus.disabled = false;
    busy = false;
    if (model && !$('dashboard').hidden) $('next').disabled = model.start >= monday(model.today);
  }
}
function proofUrl(id, day) {
  return '/api/proof?user=' + id + '&day=' + day;
}
function renderFriend(friend) {
  const block = make('article', '', 'friend');
  const head = make('div', '', 'friend-head');
  const initials = make('span', Array.from(friend.name)[0]?.toUpperCase(), 'initial');
  initials.setAttribute('aria-hidden', 'true');
  const details = make('div');
  details.append(make('h3', friend.name + (friend.id === model.userId ? ' (you)' : '')),
    make('p', friend.streak + '-day streak · Best ' + friend.longest, 'streak'));
  const visits = friend.days.filter(day => day.status === 'went').length;
  head.append(initials, details, make('span', visits + ' / ' + model.goal + ' visits', 'count'));
  const days = make('div', '', 'days');
  for (const entry of friend.days) {
    const date = calendar(entry.day);
    const future = entry.day > model.today;
    const day = make('div', '', 'day');
    const marker = make('span', future ? '–' : symbols[entry.status],
      'day-state ' + entry.status + (future ? ' future' : '') + (entry.day === model.today ? ' current' : ''));
    marker.title = full.format(date) + ' · ' + (future ? 'Upcoming' : statuses[entry.status]);
    marker.setAttribute('role', 'img');
    marker.setAttribute('aria-label', marker.title);
    day.append(make('span', weekday.format(date)), marker);
    if (entry.proof) {
      const play = make('button', '▶');
      play.type = 'button';
      play.setAttribute('aria-label', 'Play ' + friend.name + '’s proof for ' + full.format(date));
      play.addEventListener('click', () => {
        $('viewer-title').textContent = friend.name + ' · ' + short.format(date);
        $('viewer-video').src = proofUrl(friend.id, entry.day);
        $('viewer').showModal();
      });
      day.append(play);
    }
    days.append(day);
  }
  block.append(head, days);
  return block;
}
function render() {
  const me = model.friends.find(friend => friend.id === model.userId);
  const ownDay = me.days.find(entry => entry.day === selected);
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: model.zone, timeStyle: 'short' });
  $('arrival-date').textContent = short.format(calendar(selected)) + ' · Check-ins (' + model.zone + ')';
  $('arrivals').replaceChildren(...model.friends.map(friend => {
    const entry = friend.days.find(item => item.day === selected);
    const row = make('p');
    const label = entry.arrival ? clock.format(new Date(entry.arrival))
      : entry.status === 'went' ? 'Went · manual' : 'No check-in';
    row.append(make('strong', friend.name), make('span', label));
    return row;
  }));
  $('login').hidden = true;
  $('logout').hidden = false;
  $('dashboard').hidden = false;
  $('greeting').textContent = 'HEY, ' + me.name.toUpperCase();
  $('goal').textContent = model.goal + (model.goal === 1 ? ' visit' : ' visits');
  $('week').textContent = short.format(calendar(model.start)) + ' – ' + short.format(calendar(shift(model.start, 6)))
    + ', ' + calendar(shift(model.start, 6)).getUTCFullYear();
  dateInput.max = model.today;
  dateInput.value = selected;
  $('selected-date').textContent = full.format(calendar(selected));
  for (const button of document.querySelectorAll('[data-status]')) {
    button.setAttribute('aria-pressed', String(button.dataset.status === (ownDay?.status || 'pending')));
  }
  const oldWeek = selected < monday(model.today);
  const hasProof = Boolean(ownDay?.proof);
  const canUpload = !oldWeek && ownDay?.status === 'went' && !hasProof;
  $('upload').hidden = !canUpload;
  $('storage').textContent = model.mode === 'onedrive' ? 'OneDrive' : 'Local storage';
  $('proof-help').textContent = hasProof ? 'Proof is visible to signed-in friends.' :
    oldWeek ? 'Proof expires when a new week begins.' :
    canUpload ? 'MP4, MOV, or WebM · up to 25 MB.' : 'Mark Went to add a video for this day.';
  const video = $('own-video');
  video.hidden = !hasProof;
  $('remove-video').hidden = !hasProof;
  if (hasProof && video.getAttribute('src') !== proofUrl(me.id, selected)) video.src = proofUrl(me.id, selected);
  if (!hasProof && video.hasAttribute('src')) {
    video.removeAttribute('src');
    video.load();
  }
  $('friends').replaceChildren(...model.friends.map(renderFriend));
  $('retention').textContent = 'Proof expires every Monday at midnight (' + model.zone + '). Your attendance history stays.';
}
async function refresh(requestedWeek = week, requestedDay = selected) {
  const next = await api('dashboard' + (requestedWeek ? '?week=' + requestedWeek : ''));
  week = next.start;
  selected = requestedDay || next.today;
  model = next;
  render();
}
async function start() {
  let session;
  try {
    session = await api('session');
    if (typeof session.signedIn !== 'boolean' || !Array.isArray(session.demo)) throw new Error('Invalid session response');
  } catch {
    throw new Error('Could not connect to Gym Duo. Run npm start in the project folder, then open the address printed in Terminal.');
  }
  if (session.signedIn) return refresh();
  model = undefined;
  $('dashboard').hidden = true;
  $('logout').hidden = true;
  $('login').hidden = false;
  $('demo').hidden = session.demo.length === 0;
  $('demo').replaceChildren(...session.demo.map(account =>
    make('p', 'Local demo · ' + account.username + ' / ' + account.password)));
}
$('sign-in').addEventListener('submit', event => {
  event.preventDefault();
  void action(async () => {
    await post('login', Object.fromEntries(new FormData(event.currentTarget)));
    $('sign-in').reset();
    week = '';
    selected = '';
    await refresh();
  });
});
$('logout').addEventListener('click', () => void action(async () => {
  clearKey();
  $('shortcut').open = false;
  await post('logout', {});
  document.querySelectorAll('video[src]').forEach(video => {
    video.removeAttribute('src');
    video.load();
  });
  $('upload').reset();
  await start();
}));
dateInput.addEventListener('change', () => {
  const day = dateInput.value;
  if (day && day <= model.today) void action(() => refresh(monday(day), day));
  else dateInput.value = selected;
});
for (const [id, offset] of [['previous', -7], ['next', 7]]) {
  $(id).addEventListener('click', () => void action(() => {
    const target = shift(week, offset);
    return refresh(target, target === monday(model.today) ? model.today : target);
  }));
}
for (const button of document.querySelectorAll('[data-status]')) {
  button.addEventListener('click', () => void action(async () => {
    const status = button.dataset.status;
    const current = document.querySelector('[data-status][aria-pressed="true"]')?.dataset.status;
    if (current === status) return;
    if (current && current !== 'pending') {
      const date = full.format(calendar(selected));
      if (!window.confirm('Are you sure you want to change ' + date + ' from ' + statuses[current] + ' to ' + statuses[status] + '?')) return;
    }
    await post('attendance?day=' + selected, { status });
    await refresh();
    notice('Attendance saved.');
  }));
}
$('upload').addEventListener('submit', event => {
  event.preventDefault();
  void action(async () => {
    const video = $('file').files[0];
    if (!video) return;
    if (video.size > 25 * 1024 * 1024) throw new Error('Choose a video up to 25 MB');
    const extension = video.name.split('.').pop().toLowerCase();
    const formats = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
    await api('proof?day=' + selected, { method: 'POST', body: video,
      headers: { 'Content-Type': formats[extension] || video.type } });
    $('upload').reset();
    await refresh();
    notice('Video proof uploaded.');
  });
});
$('remove-video').addEventListener('click', () => void action(async () => {
  const date = full.format(calendar(selected));
  if (!window.confirm('Remove your video proof for ' + date + '? Your attendance will stay saved.')) return;
  await post('proof/remove?day=' + selected, {});
  await refresh();
  notice('Video removed.');
}));
$('close-video').addEventListener('click', () => $('viewer').close());
$('viewer').addEventListener('close', () => {
  $('viewer-video').removeAttribute('src');
  $('viewer-video').load();
});
for (const video of document.querySelectorAll('video')) {
  video.addEventListener('error', () => {
    if (video.hasAttribute('src')) notice('This video could not be played. Try a browser that supports its format.', true);
  });
}
void action(start);

$('endpoint').value = location.origin + '/api/check-in';
$('endpoint').onclick = event => event.target.select();
function clearKey() {
  $('bearer').value = '';
  $('secret').hidden = true;
  $('key-result').textContent = '';
}
window.addEventListener('pagehide', clearKey);
$('hide-key').onclick = clearKey;
$('shortcut').ontoggle = () => { if (!$('shortcut').open) clearKey(); };
for (const operation of ['create', 'revoke']) {
  $(operation + '-key').onclick = () => action(async () => {
    if (!confirm('This disables any previous shortcut key for your account. Continue?')) return;
    clearKey();
    const result = await post('shortcut', { action: operation });
    if (result.token) {
      $('bearer').value = 'Bearer ' + result.token;
      $('secret').hidden = false;
      $('key-result').textContent = 'Copy now. This value cannot be retrieved later.';
    } else $('key-result').textContent = 'Key revoked.';
  });
}
$('copy-key').onclick = () => action(async () => {
  await navigator.clipboard.writeText($('bearer').value);
  $('key-result').textContent = 'Copied. Paste into Authorization, then tap Done.';
});
