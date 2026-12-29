// The tracker knows two things: what the person intends (goals) and what they
// do (events). It has no idea that a narrator exists.
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { jsonStore, sessionLog } from '../shared/home.js';
import { createScrubber } from '../shared/privacy.js';
import { HttpError } from '../shared/http.js';
import { Handoffs } from './handoffs.js';

export const DEFAULT_CONFIG = {
  watchTerminal: true,
  watchEditor: true,
  watchBrowserTitles: true,
  watchChat: true,
  blockedSites: ['mail.google.com', 'outlook.live.com', 'outlook.office.com', 'calendar.google.com', 'web.whatsapp.com', 'messages.google.com', 'accounts.google.com', 'dashboard.twitch.tv'],
  hiddenWords: [],
};

const GOAL_STATUSES = ['active', 'paused', 'done'];
const AGENTS = ['claude', 'codex', 'antigravity'];
const LONG_COMMAND_MS = 10_000;
const KEEP_IN_MEMORY = 2000;

const clip = (text, max) => {
  const clean = String(text ?? '').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

export class Tracker extends EventEmitter {
  constructor({ identity, now = Date.now } = {}) {
    super();
    this.now = now;
    this.identity = identity;
    this.configStore = jsonStore('tracker.json', DEFAULT_CONFIG);
    this.goalStore = jsonStore('goals.json', []);
    this.log = sessionLog('events');
    this.events = [];
    this.seq = 0;
    this.focus = { app: 'unknown' };
    this.running = new Map();
    this.sources = {};
    this.handoffs = new Handoffs({ now, emit: (type, data) => this.record('agent', type, data) });
    this.rebuildScrubber();
  }

  rebuildScrubber() { this.scrub = createScrubber(this.identity, this.config.hiddenWords); }
  get config() { return this.configStore.get(); }

  updateConfig(patch) {
    const next = { ...this.config };
    for (const [key, value] of Object.entries(patch || {})) {
      if (!(key in DEFAULT_CONFIG)) throw new HttpError(400, `Unknown setting: ${key}`);
      if (Array.isArray(DEFAULT_CONFIG[key]) ? !(Array.isArray(value) && value.every((v) => typeof v === 'string')) : typeof value !== typeof DEFAULT_CONFIG[key]) {
        throw new HttpError(400, `Wrong value for ${key}`);
      }
      next[key] = value;
    }
    this.configStore.set(next);
    this.rebuildScrubber();
    return next;
  }

  record(source, type, data = {}) {
    // App and agent names come from our own short lists, so they're never private.
    const { app, agent, ...rest } = data;
    const event = { seq: ++this.seq, at: this.now(), source, type, ...(app && { app }), ...(agent && { agent }), ...this.scrub(rest) };
    this.events.push(event);
    if (this.events.length > KEEP_IN_MEMORY) this.events.shift();
    this.log.write(event);
    this.emit('event', event);
    return event;
  }

  seen(source, problem = null) { this.sources[source] = { at: this.now(), problem }; }

  // --- Goals -------------------------------------------------------------

  get goals() { return this.goalStore.get(); }

  addGoal(text) {
    const goal = { id: randomUUID().slice(0, 8), text: clip(this.scrub(text), 600), status: 'active', createdAt: this.now() };
    if (!goal.text) throw new HttpError(400, 'Write a goal first');
    this.goalStore.set([...this.goals, goal]);
    this.record('goals', 'goal.added', { goal: goal.text });
    return goal;
  }

  updateGoal(id, { text, status } = {}) {
    const goal = this.goals.find((g) => g.id === id);
    if (!goal) throw new HttpError(404, 'That goal no longer exists');
    if (status !== undefined && !GOAL_STATUSES.includes(status)) throw new HttpError(400, 'Unknown goal status');
    const next = { ...goal, ...(status && { status }), ...(text?.trim() && { text: clip(this.scrub(text), 600) }) };
    this.goalStore.set(this.goals.map((g) => (g.id === id ? next : g)));
    if (next.text !== goal.text) this.record('goals', 'goal.changed', { from: goal.text, goal: next.text });
    if (next.status !== goal.status) this.record('goals', `goal.${next.status}`, { goal: next.text });
    return next;
  }

  removeGoal(id) { this.goalStore.set(this.goals.filter((g) => g.id !== id)); }

  addNote(text) {
    if (!text?.trim()) throw new HttpError(400, 'Write something first');
    return this.record('person', 'note', { text: clip(this.scrub(text), 600) });
  }

  /** Written by strangers. Kept apart from notes, which come from the person. */
  addChat({ viewer, text }) {
    if (!this.config.watchChat) return;
    this.seen('chat');
    this.record('chat', 'chat.message', { viewer: clip(this.scrub(viewer), 40), text: clip(this.scrub(text), 200) });
  }

  // --- What the person does ------------------------------------------------

  setFocus(focus) {
    const before = this.focus;
    this.focus = { ...focus, title: focus.title ? clip(this.scrub(focus.title), 160) : undefined };
    if (before.app !== this.focus.app || before.title !== this.focus.title) {
      this.record('focus', 'focus', { app: this.focus.app, title: this.focus.title });
    }
    this.handoffs.look(this.surface());
  }

  setEditorSurface(surface) {
    this.editorSurface = surface;
    this.handoffs.look(this.surface());
  }

  surface() { return { app: this.focus.app, tty: this.focus.tty, editor: this.editorSurface }; }

  shell({ phase, id, command, exit, ms, folder }) {
    if (!this.config.watchTerminal || !id) return;
    this.seen('terminal');
    if (phase === 'start') {
      // Clean first, then shorten: half a key wouldn't be recognised as one.
      const text = clip(this.scrub(command), 300);
      if (!text) return;
      // Commands that keep going (servers, agents) are reported once, as running.
      const timer = setTimeout(() => {
        const entry = this.running.get(id);
        if (entry) { entry.reported = true; this.record('terminal', 'command.running', { command: text, folder }); }
      }, LONG_COMMAND_MS);
      timer.unref?.();
      this.running.set(id, { command: text, timer });
      return;
    }
    const entry = this.running.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.running.delete(id);
    this.record('terminal', 'command.finished', { command: entry.command, folder, exitCode: Number(exit) || 0, seconds: Math.round((Number(ms) || 0) / 1000) });
  }

  editor({ type, ...data }) {
    if (!this.config.watchEditor) return;
    this.seen('editor');
    if (type === 'surface') { this.setEditorSurface(data); return; }
    const allowed = { open: ['file', 'project'], save: ['file', 'project', 'added', 'removed', 'lines'], problems: ['errors', 'warnings'], task: ['name', 'exitCode'], debug: ['name', 'state'] };
    if (!allowed[type]) throw new HttpError(400, 'Unknown editor event');
    const clean = Object.fromEntries(allowed[type].filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));
    if (clean.lines) clean.lines = clean.lines.slice(0, 8).map((line) => clip(this.scrub(line), 160));
    this.record('editor', `editor.${type}`, clean);
  }

  agent(agent, payload, where) {
    if (!AGENTS.includes(agent)) throw new HttpError(400, 'Unknown agent');
    this.seen(`agent:${agent}`);
    const { prompt, lastUserInput, last_assistant_message, ...ids } = payload || {};
    this.handoffs.hook(agent, { ...ids, ...this.scrub({ prompt, lastUserInput, last_assistant_message }) }, where, this.surface());
  }

  state() {
    return { focus: { app: this.focus.app, title: this.focus.title }, sources: this.sources, handoffs: this.handoffs.open(), goals: this.goals, config: this.config, seq: this.seq };
  }

  after(seq, limit = 500) { return this.events.filter((e) => e.seq > seq).slice(-limit); }
}
