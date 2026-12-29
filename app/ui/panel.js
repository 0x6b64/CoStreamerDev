import { api, clock, el, heard, live } from '/common.js';

const $ = (id) => document.getElementById(id);
const form = $('settings');
const SOURCES = [
  ['focus', 'App switching', 'Waiting for a first reading'],
  ['chat', 'Twitch chat', 'Not connected. Open your chat pop-out in Chrome, Brave or Edge'],
  ['camera', 'Camera', 'Not in use. Start a goal with "camera:" to use it'],
  ['terminal', 'Terminal', 'Nothing yet. Run npm run setup, then open a new tab'],
  ['editor', 'VS Code', 'Nothing yet. Run npm run setup, then reload VS Code'],
  ['agent:claude', 'Claude Code', 'No tasks seen yet'],
  ['agent:codex', 'Codex', 'No tasks seen yet'],
  ['agent:antigravity', 'Antigravity', 'No tasks seen yet'],
];
let view;
let localProblem = '';
let editing = null;
const drawn = {};

async function act(work) {
  try { localProblem = ''; await work(); } catch (error) { localProblem = error.message; }
  showProblem();
}
function showProblem() {
  const text = localProblem || view?.problem || '';
  $('problem').hidden = !text;
  $('problem').textContent = text;
}
/** Redraws a part only when its data changed, so typing is never interrupted. */
function once(name, data, draw) {
  const key = JSON.stringify(data);
  if (drawn[name] === key) return;
  drawn[name] = key;
  draw();
}

function goalItem(goal) {
  const set = (patch) => () => act(() => api('PATCH', `/api/goals/${goal.id}`, patch));
  const button = (label, onclick) => el('button', { type: 'button', textContent: label, onclick });
  if (editing === goal.id) {
    const box = el('textarea', { rows: 4, value: goal.text, ariaLabel: 'Goal' });
    const stop = () => { editing = null; drawGoals(); };
    return el('li', {}, box, el('div', { className: 'actions' },
      button('Save goal', () => act(async () => { await api('PATCH', `/api/goals/${goal.id}`, { text: box.value }); stop(); })), button('Cancel', stop)));
  }
  const active = goal.status === 'active';
  return el('li', { className: active ? '' : 'off' }, el('p', { className: 'text', textContent: goal.text }),
    el('div', { className: 'actions' },
      ...(active ? [button('Done', set({ status: 'done' })), button('Pause', set({ status: 'paused' })), button('Edit', () => { editing = goal.id; drawGoals(); })]
        : [el('span', { className: 'state', textContent: goal.status === 'done' ? 'Done' : 'Paused' }), button('Make active', set({ status: 'active' }))]),
      button('Remove', () => act(() => api('DELETE', `/api/goals/${goal.id}`)))));
}
function drawGoals() {
  const order = { active: 0, paused: 1, done: 2 };
  $('goals').replaceChildren(...view.goals.toSorted((a, b) => order[a.status] - order[b.status]).map(goalItem));
}

function fill(values) {
  for (const [name, value] of Object.entries(values)) {
    const field = form.elements[name];
    if (!field || field === document.activeElement) continue;
    if (field.type === 'checkbox') field.checked = value;
    else field.value = Array.isArray(value) ? value.join('\n') : value;
  }
  const show = (attribute, chosen) => form.querySelectorAll(`[data-${attribute}]`).forEach((n) => { n.hidden = !n.dataset[attribute].split(' ').includes(chosen); });
  if (values.model) show('for', values.model);
  if (values.voice) show('voice', values.voice);
}

function draw(next) {
  view = next;
  document.body.dataset.busy = view.busy || '';
  document.body.dataset.paused = view.paused;
  $('pause').textContent = view.paused ? 'Resume' : 'Pause';
  $('status').textContent = view.paused ? 'Paused. What you do now won\'t be mentioned.' : { thinking: 'Thinking of something to say', speaking: 'Talking' }[view.busy] || 'Watching';
  showProblem();
  once('goals', view.goals, drawGoals);
  once('settings', view.settings, () => fill(view.settings));
  once('tracking', view.tracking, () => fill(view.tracking));
  once('transcript', view.transcript, () => {
    $('transcript').replaceChildren(...(view.transcript.length ? view.transcript.toReversed().map((t) => el('li', {}, el('time', { textContent: clock(t.at) }), ...heard(t), t.text))
      : [el('li', { textContent: 'Nothing yet. Add a goal and it will introduce the stream.' })]));
  });
  $('clear').hidden = !view.transcript.length;
  once('sources', view.sources, () => {
    $('sources').replaceChildren(...SOURCES.map(([key, name, waiting]) => {
      const s = view.sources[key];
      return el('li', { className: s?.problem ? 'bad' : '' }, name, el('small', { textContent: s ? s.problem || `Last heard from at ${clock(s.at)}` : waiting }));
    }));
  });
}

$('add-goal').onsubmit = (e) => { e.preventDefault(); act(async () => { await api('POST', '/api/goals', { text: $('goal-text').value }); $('goal-text').value = ''; }); };
$('note').onsubmit = (e) => { e.preventDefault(); act(async () => { await api('POST', '/api/notes', { text: $('note-text').value }); $('note-text').value = ''; }); };
$('pause').onclick = () => act(() => api('POST', '/api/pause', { paused: !view.paused }));
$('clear').onclick = () => act(() => api('POST', '/api/clear'));
// Only the app's own window shares its camera settings with the pictures.
$('camera-view').hidden = !navigator.userAgent.includes('Electron');
$('camera-view').onclick = () => window.open('/camera');
$('test-voice').onclick = () => act(() => api('POST', '/api/test-voice'));
form.onsubmit = (e) => e.preventDefault();
form.onchange = ({ target }) => {
  const tracking = Boolean(target.closest('#tracking'));
  const value = target.type === 'checkbox' ? target.checked : target.type === 'number' ? Number(target.value)
    : target.tagName === 'TEXTAREA' ? target.value.split('\n').map((s) => s.trim()).filter(Boolean) : target.value.trim();
  act(() => api('PATCH', tracking ? '/api/tracking' : '/api/settings', { [target.name]: value }));
};
$('obs').textContent = `${location.origin}/widget`;
live(draw, (lost) => { localProblem = lost ? 'Lost contact with the app. Start it again with npm start.' : ''; showProblem(); });
