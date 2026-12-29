// Reads the tracker through its API, decides when to speak, and speaks.
import { EventEmitter } from 'node:events';
import { jsonStore, sessionLog } from '../shared/home.js';
import { createScrubber } from '../shared/privacy.js';
import { ask as askModel, SEEING } from './models/index.js';
import { cameraTasks } from './camera.js';
import { buildPrompt, parseReply, systemPrompt, oneSentence } from './prompt.js';
import { nextMoment } from './timing.js';

const KEEP_EVENTS = 120;
const KEEP_REMARKS = 8;
const HISTORY = 3;
const CHAT_EXPIRES = 2 * 60_000; // an answer later than this makes no sense

export class Narrator extends EventEmitter {
  constructor({ tracker, voice, config, identity, camera, ask = askModel, now = Date.now }) {
    super();
    Object.assign(this, { tracker, voice, config, identity, camera, ask, now });
    const start = now();
    this.startedAt = start;
    this.seq = null;
    this.events = [];
    this.fresh = [];
    this.chat = null; // the newest chat message not answered yet
    this.goals = [];
    this.handoffs = [];
    this.sources = {};
    this.picture = null; // the last one talked about, in memory only
    this.cameraStatus = null;
    this.trackerConfig = {};
    this.summary = { done: '', now: '' };
    this.transcript = [];
    this.timing = { lastSpokenAt: start, lastRemarkAt: start, lastCallAt: 0, lastChatCallAt: 0, lastWasChat: false, lastRecapAt: start, eventsSinceRecap: 0, offGoalSince: null, teasedAt: null, askedAt: null, filledQuiet: false };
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
      problem: this.problem, sources: { ...this.sources, ...(this.cameraStatus && { camera: this.cameraStatus }) }, handoffs: this.handoffs, settings: this.config.get(), tracking: this.trackerConfig, startedAt: this.startedAt,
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
    const received = await this.tracker.get(`/v1/events?after=${this.seq}`);
    if (received.length) this.seq = received.at(-1).seq;
    // Viewers' words are kept apart, so they never pass for something the person did.
    const events = received.filter((e) => e.type !== 'chat.message');
    if (!this.paused) this.chat = received.findLast((e) => e.type === 'chat.message') ?? this.chat;
    if (events.length) {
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
    if (!cameraTasks(this.goals).length) Object.assign(this, { picture: null, cameraStatus: null });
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
    if (this.failures && this.now() - Math.max(this.timing.lastCallAt, this.timing.lastChatCallAt) < Math.min(30_000 * 2 ** this.failures, 600_000)) return;
    if (this.chat && this.now() - this.chat.at > CHAT_EXPIRES) this.chat = null;
    const moment = nextMoment({ ...this.timing, chat: this.chat, fresh: this.fresh, recent: this.events, goals: this.goals }, this.now(), this.config.get());
    if (moment) await this.narrate(moment);
  }

  setProblem(problem) {
    if (this.problem === problem) return;
    this.problem = problem;
    this.changed();
  }

  /** Pictures for the model: the last one talked about, if it shows the same goals, and a new one. Empty if the camera can't be seen. */
  async look(tasks, signal) {
    const { model } = this.config.get();
    try {
      if (!this.camera) throw new Error('The camera needs the desktop app. Start it with npm start');
      if (!SEEING.includes(model)) throw new Error('This model can\'t look at pictures. Choose Claude Code, Codex or a model server');
      const picture = { at: this.now(), tasks: tasks.join('\n'), data: await this.camera({ signal }) };
      this.cameraStatus = { at: picture.at, problem: null };
      return [...(this.picture?.tasks === picture.tasks ? [this.picture] : []), picture];
    } catch (error) {
      if (!signal.aborted) this.cameraStatus = { at: this.now(), problem: error.message };
      return [];
    }
  }

  async narrate(moment) {
    const startedAt = this.now();
    const chat = moment.kind === 'chat' ? this.chat : null;
    const used = chat ? [] : this.fresh;
    if (chat) {
      this.chat = null;
      this.timing.lastChatCallAt = startedAt;
    } else {
      this.fresh = [];
      this.timing.lastCallAt = startedAt;
    }
    this.busy = 'thinking';
    this.changed();
    const settings = this.config.get();
    const tasks = chat ? [] : cameraTasks(this.goals); // viewers don't get to aim the camera
    const controller = new AbortController();
    this.controller = controller;
    const entry = { at: startedAt, moment: moment.kind, model: settings.model, modelName: settings.modelName, tone: settings.tone };
    try {
      const pictures = tasks.length ? await this.look(tasks, controller.signal) : undefined;
      if (controller.signal.aborted) throw new Error('Paused');
      if (moment.kind === 'camera' && !pictures.length) {
        if (!used.length) return; // nothing to see and nothing else to talk about
        moment = { ...moment, kind: 'steady' };
      }
      const system = systemPrompt(settings.tone);
      const prompt = buildPrompt({
        moment, chat, goals: this.goals, handoffs: this.handoffs, events: this.events, fresh: used, summary: this.summary, history: this.history,
        remarks: this.transcript.slice(-KEEP_REMARKS).map((t) => t.text), size: settings.contextSize, now: this.now(), pictures,
      });
      // The log notes how many pictures were sent, never the pictures.
      Object.assign(entry, { moment: moment.kind, prompt, ...(pictures && { pictures: pictures.length }) });
      const raw = await this.ask({ system, prompt, images: pictures?.map((p) => p.data) ?? [], config: settings, signal: controller.signal });
      if (controller.signal.aborted) throw new Error('Paused');
      const { alignment, ...words } = parseReply(raw);
      const reply = { alignment, ...this.scrub(words) };
      // "[hidden]" is fine on file, but sounds odd out loud.
      const clean = (text) => text.replace(/\[(hidden|email|secret)\]/g, 'something private');
      // Shortened only after scrubbing, so half a secret can't slip past the filter.
      const remark = oneSentence(clean(reply.remark));
      this.failures = 0;
      this.problem = null;
      this.log.write({ ...entry, reply, seconds: (this.now() - startedAt) / 1000 });
      if (chat) {
        // Nothing else in the reply counts, or viewers could steer the summary and goals.
        this.timing.lastWasChat = true;
        if (remark) await this.say(remark, 'chat', { viewer: clean(chat.viewer), text: clean(chat.text) });
        return;
      }
      this.timing.lastWasChat = false;
      this.summary = { done: clean(reply.done) || this.summary.done, now: clean(reply.now) || this.summary.now };
      if (pictures?.length) {
        this.picture = pictures.at(-1);
        this.timing.eventsSinceRecap += 1; // practice counts as something to recap
      }
      // Someone at their desk can't be called off goal while the camera can't be seen.
      this.applyMoment(moment, pictures && !pictures.length && alignment === 'off_goal' ? 'unclear' : alignment);
      this.saveHistory();
      if (remark) await this.say(remark, moment.kind);
    } catch (error) {
      if (!controller.signal.aborted) {
        this.failures += 1;
        this.fresh = [...used, ...this.fresh];
        this.chat ??= chat;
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

  /** `heard` is a chat message to read out first. Both go to the voice as one piece, so there is no gap between them. */
  async say(text, kind, heard) {
    const line = { at: this.now(), text, kind, ...(heard && { heard }) };
    this.transcript.push(line);
    this.busy = 'speaking';
    this.changed();
    try {
      await this.voice.speak(heard ? `${heard.viewer} says: ${heard.text}${/[.!?…]$/.test(heard.text) ? '' : '.'} ${text}` : text);
    } catch (error) {
      this.problem = `The voice didn't work: ${error.message}`;
    }
    this.timing.lastSpokenAt = this.now();
    if (!heard) this.timing.lastRemarkAt = this.now();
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
      this.chat = null;
      this.picture = null;
    } else {
      this.timing.lastSpokenAt = this.now();
      this.timing.lastRemarkAt = this.now();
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
