// Reads the tracker through its API, decides when to speak, and speaks.
import { EventEmitter } from 'node:events';
import { jsonStore, sessionLog } from '../shared/home.js';
import { createScrubber } from '../shared/privacy.js';
import { ask as askModel } from './models/index.js';
import { buildPrompt, parseReply, systemPrompt } from './prompt.js';
import { nextMoment } from './timing.js';

const KEEP_EVENTS = 120;
const KEEP_REMARKS = 8;
const HISTORY = 3;

export class Narrator extends EventEmitter {
  constructor({ tracker, voice, config, identity, ask = askModel, now = Date.now }) {
    super();
    Object.assign(this, { tracker, voice, config, identity, ask, now });
    const start = now();
    this.startedAt = start;
    this.seq = null;
    this.events = [];
    this.fresh = [];
    this.goals = [];
    this.handoffs = [];
    this.sources = {};
    this.trackerConfig = {};
    this.summary = { done: '', now: '' };
    this.transcript = [];
    this.timing = { lastSpokenAt: start, lastCallAt: 0, lastRecapAt: start, eventsSinceRecap: 0, offGoalSince: null, teasedAt: null, askedAt: null, filledQuiet: false };
    this.paused = false;
    this.busy = null; // null, 'thinking' or 'speaking'
    this.problem = null;
    this.failures = 0;
    this.historyStore = jsonStore('history.json', []);
    this.history = this.historyStore.get().slice(-HISTORY);
    this.log = sessionLog('remarks');
  }

  view() {
    return {
      goals: this.goals, summary: this.summary, transcript: this.transcript.slice(-60), paused: this.paused, busy: this.busy,
      problem: this.problem, sources: this.sources, handoffs: this.handoffs, settings: this.config.get(), tracking: this.trackerConfig, startedAt: this.startedAt,
    };
  }

  changed() { this.emit('change', this.view()); }

  async sync() {
    const state = await this.tracker.get('/v1/state');
    // Goals carried over from earlier are greeted as new; old events are not replayed.
    if (this.seq === null) {
      this.seq = state.seq;
      this.fresh = state.goals.filter((g) => g.status === 'active').map((g) => ({ seq: 0, at: this.now(), type: 'goal.added', goal: g.text }));
      this.events = [...this.fresh];
    }
    if (state.seq < this.seq) this.seq = 0; // the tracker was restarted
    const events = await this.tracker.get(`/v1/events?after=${this.seq}`);
    if (events.length) {
      this.seq = events.at(-1).seq;
      if (!this.paused) {
        this.fresh.push(...events);
        this.events = [...this.events, ...events].slice(-KEEP_EVENTS);
        this.timing.eventsSinceRecap += events.length;
        this.timing.filledQuiet = false;
      }
      if (events.some((e) => e.type.startsWith('goal.'))) this.backOnGoal();
    }
    const before = JSON.stringify([this.goals, this.sources, this.handoffs, this.trackerConfig]);
    Object.assign(this, { goals: state.goals, sources: state.sources, handoffs: state.handoffs });
    if (JSON.stringify(state.config) !== JSON.stringify(this.trackerConfig) || !this.scrub) {
      this.trackerConfig = state.config;
      this.scrub = createScrubber(this.identity, state.config.hiddenWords);
    }
    if (JSON.stringify([this.goals, this.sources, this.handoffs, this.trackerConfig]) !== before) this.changed();
  }

  backOnGoal() { Object.assign(this.timing, { offGoalSince: null, teasedAt: null, askedAt: null }); }

  /** Runs every second or so. Safe to call at any time. */
  async tick() {
    try {
      await this.sync();
    } catch (error) {
      this.setProblem(`Can't reach the tracker: ${error.message}`);
      return;
    }
    if (this.paused || this.busy) return;
    if (this.failures && this.now() - this.timing.lastCallAt < Math.min(30_000 * 2 ** this.failures, 600_000)) return;
    const moment = nextMoment({ ...this.timing, fresh: this.fresh, recent: this.events, goals: this.goals }, this.now(), this.config.get());
    if (moment) await this.narrate(moment);
  }

  setProblem(problem) {
    if (this.problem === problem) return;
    this.problem = problem;
    this.changed();
  }

  async narrate(moment) {
    const startedAt = this.now();
    const used = this.fresh;
    this.fresh = [];
    this.timing.lastCallAt = startedAt;
    this.busy = 'thinking';
    this.changed();
    const settings = this.config.get();
    const system = systemPrompt(settings.tone);
    const prompt = buildPrompt({
      moment, goals: this.goals, handoffs: this.handoffs, events: this.events, fresh: used, summary: this.summary, history: this.history,
      remarks: this.transcript.slice(-KEEP_REMARKS).map((t) => t.text), size: settings.contextSize, now: startedAt,
    });
    const controller = new AbortController();
    this.controller = controller;
    const entry = { at: startedAt, moment: moment.kind, model: settings.model, modelName: settings.modelName, tone: settings.tone, prompt };
    try {
      const raw = await this.ask({ system, prompt, config: settings, signal: controller.signal });
      if (controller.signal.aborted) throw new Error('Paused');
      const { alignment, ...words } = parseReply(raw);
      const reply = { alignment, ...this.scrub(words) };
      // "[hidden]" is fine on file, but sounds odd out loud.
      const clean = (text) => text.replace(/\[(hidden|email|secret)\]/g, 'something private');
      const remark = clean(reply.remark);
      this.failures = 0;
      this.problem = null;
      this.summary = { done: clean(reply.done) || this.summary.done, now: clean(reply.now) || this.summary.now };
      this.applyMoment(moment, reply.alignment);
      this.saveHistory();
      this.log.write({ ...entry, reply, seconds: (this.now() - startedAt) / 1000 });
      if (remark) await this.say(remark, moment.kind);
    } catch (error) {
      if (!controller.signal.aborted) {
        this.failures += 1;
        this.fresh = [...used, ...this.fresh];
        this.problem = error.message;
        this.log.write({ ...entry, error: error.message });
      }
    } finally {
      this.controller = null;
      this.busy = null;
      this.changed();
    }
  }

  applyMoment(moment, alignment) {
    const now = this.now();
    if (moment.kind === 'recap') Object.assign(this.timing, { lastRecapAt: now, eventsSinceRecap: 0 });
    if (moment.kind === 'quiet') this.timing.filledQuiet = true;
    if (alignment === 'on_goal') this.backOnGoal();
    else if (alignment === 'off_goal') this.timing.offGoalSince ??= now;
    if (moment.kind === 'drift.tease' && this.timing.offGoalSince) this.timing.teasedAt = now;
    if (moment.kind === 'drift.ask' && this.timing.offGoalSince) this.timing.askedAt = now;
  }

  async say(text, kind) {
    const line = { at: this.now(), text, kind };
    this.transcript.push(line);
    this.busy = 'speaking';
    this.changed();
    try {
      await this.voice.speak(text);
    } catch (error) {
      this.problem = `The voice didn't work: ${error.message}`;
    }
    this.timing.lastSpokenAt = this.now();
  }

  saveHistory() {
    if (!this.summary.done) return;
    const date = new Date(this.startedAt).toISOString().slice(0, 10);
    const earlier = this.historyStore.get().filter((h) => h.startedAt !== this.startedAt);
    const goals = this.goals.filter((g) => g.status !== 'paused').map((g) => g.text.slice(0, 120));
    this.historyStore.set([...earlier, { startedAt: this.startedAt, date, goals, done: this.summary.done }].slice(-20));
  }

  /** The panic button: silence at once, and nothing seen while paused is kept. */
  setPaused(paused) {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) {
      this.controller?.abort();
      this.voice.stop();
      this.fresh = [];
    } else {
      this.timing.lastSpokenAt = this.now();
    }
    this.changed();
  }

  clearTranscript() {
    this.voice.stop();
    this.transcript = [];
    this.summary = { done: '', now: '' };
    this.changed();
  }
}
