import { api, clock, el, heard, live } from '/common.js';

const $ = (id) => document.getElementById(id);
const desktop = new URLSearchParams(location.search).has('desktop');
$('controls').hidden = !desktop;
let view;
let drawn = '';

$('pause').onclick = () => api('POST', '/api/pause', { paused: !view.paused });
$('settings').onclick = () => window.open('/panel');

function line(node, label, text) {
  node.hidden = !text;
  node.replaceChildren(el('b', { textContent: `${label} ` }), text);
}

function draw(next) {
  view = next;
  document.body.dataset.busy = view.busy || '';
  document.body.dataset.paused = view.paused;
  $('pause').textContent = view.paused ? 'Resume' : 'Pause';

  const goals = view.goals.filter((g) => g.status === 'active').map((g) => g.text.split(/\n|(?<=[.!?])\s/)[0].replace(/\.$/, ''));
  $('goal').textContent = view.paused ? 'Back in a moment' : goals.length ? goals.join(' + ') : 'No goal yet';
  // While paused, nothing already said stays on screen.
  line($('done'), 'Done', view.paused ? '' : view.summary.done);
  line($('now'), 'Now', view.paused ? '' : view.summary.now);

  const lines = view.paused ? [] : view.transcript;
  const key = JSON.stringify([view.paused, lines]);
  if (key === drawn) return;
  drawn = key;
  const list = $('transcript');
  list.replaceChildren(...(lines.length
    ? lines.map((t) => el('li', {}, el('time', { textContent: clock(t.at) }), ...heard(t), t.text))
    : [el('li', { className: 'empty', textContent: view.paused ? 'The narrator is paused.' : 'Warming up. The first remark is on its way.' })]));
  // Start of the newest remark, so it is readable from the top.
  list.scrollTop = lines.length ? list.lastElementChild.offsetTop - list.offsetTop - 14 : 0;
}

live(draw, () => { document.body.dataset.busy = ''; });
