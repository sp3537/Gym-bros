const $ = id => document.getElementById(id);
const dateInput = $('date');
const weekday = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' });
const short = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('en', { dateStyle: 'full', timeZone: 'UTC' });
const calendar = day => new Date(day + 'T00:00:00Z');
const shift = (day, offset) => {
  const value = calendar(day);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};
const monday = day => shift(day, -((calendar(day).getUTCDay() + 6) % 7));
const make = (tag, content, className) => {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
};
let model;
let week = '';
let selected = '';
let busy = false;

async function api(path) {
  const response = await fetch('/api/' + path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request failed');
  return data;
}
function notice(message, error = false) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  $('notice').classList.toggle('error', error);
}
async function action(callback) {
  if (busy) return;
  busy = true;
  try { await callback(); }
  catch (error) { notice(error.message, true); }
  finally {
    busy = false;
    if (model) $('next').disabled = model.start >= monday(model.today);
  }
}
function renderFriend(friend) {
  const block = make('article', '', 'friend');
  const head = make('div', '', 'friend-head');
  const initials = make('span', Array.from(friend.name)[0]?.toUpperCase(), 'initial');
  initials.setAttribute('aria-hidden', 'true');
  const details = make('div');
  details.append(make('h3', friend.name), make('p', friend.streak + '-day streak · Best ' + friend.longest, 'streak'));
  const visits = friend.days.filter(day => day.status === 'went').length;
  head.append(initials, details, make('span', visits + ' / ' + model.goal + ' visits', 'count'));
  const days = make('div', '', 'days');
  for (const entry of friend.days) {
    const date = calendar(entry.day);
    const future = entry.day > model.today;
    const day = make('div', '', 'day');
    const marker = make('span', future ? '–' : entry.status === 'went' ? '✓' : '·',
      'day-state ' + entry.status + (future ? ' future' : '') + (entry.day === model.today ? ' current' : ''));
    marker.title = full.format(date) + ' · ' + (future ? 'Upcoming' : entry.status === 'went' ? 'Checked in' : 'No check-in');
    marker.setAttribute('role', 'img');
    marker.setAttribute('aria-label', marker.title);
    day.append(make('span', weekday.format(date)), marker);
    days.append(day);
  }
  block.append(head, days);
  return block;
}
function render() {
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: model.zone, timeStyle: 'short' });
  $('arrivals').replaceChildren(...model.friends.map(friend => {
    const entry = friend.days.find(item => item.day === selected);
    const row = make('p');
    row.append(make('strong', friend.name), make('span', entry?.arrival ? clock.format(new Date(entry.arrival)) : 'No check-in'));
    return row;
  }));
  $('goal').textContent = model.goal + (model.goal === 1 ? ' visit' : ' visits');
  $('week').textContent = short.format(calendar(model.start)) + ' – ' + short.format(calendar(shift(model.start, 6)));
  dateInput.max = model.today;
  dateInput.value = selected;
  $('selected-date').textContent = full.format(calendar(selected));
  $('friends').replaceChildren(...model.friends.map(renderFriend));
}
async function refresh(requestedWeek = week, requestedDay = selected) {
  const next = await api('dashboard' + (requestedWeek ? '?week=' + requestedWeek : ''));
  week = next.start;
  selected = requestedDay || next.today;
  model = next;
  $('dashboard').hidden = false;
  render();
}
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
$('endpoint').value = location.origin + '/api/check-in';
$('endpoint').onclick = event => event.target.select();
void action(() => refresh());
