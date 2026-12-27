// Work given to coding agents. The rule: record the task when it is handed
// over, and the outcome only once the person goes back and looks at it.
const clip = (text, max) => {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};
const PROMPT_EVENTS = ['UserPromptSubmit', 'PreInvocation'];

export class Handoffs {
  constructor({ emit, now }) {
    this.emit = emit;
    this.now = now;
    this.sessions = new Map();
  }

  hook(agent, payload = {}, where = {}, surface) {
    const session = String(payload.session_id || payload.conversationId || '');
    const event = payload.hook_event_name || payload.hookEventName;
    if (!session || !event) return;
    const key = `${agent}:${session}`;
    const current = this.sessions.get(key);

    if (PROMPT_EVENTS.includes(event)) {
      const task = clip(payload.prompt ?? payload.lastUserInput, 500);
      // Messages the agent sends itself arrive wrapped in tags.
      if (!task || task.startsWith('<')) return;
      if (current?.status === 'working' && current.task === task) return;
      if (current?.status === 'finished') this.reveal(key);
      this.sessions.set(key, { agent, task, status: 'working', since: this.now(), where });
      this.emit('agent.handoff', { agent, task });
    } else if (event === 'Stop' && current?.status === 'working') {
      Object.assign(current, { status: 'finished', outcome: clip(payload.last_assistant_message, 700), finishedAt: this.now() });
      this.look(surface);
    }
  }

  /** Called whenever the person looks somewhere new. */
  look(surface) {
    for (const [key, session] of this.sessions) {
      if (session.status === 'finished' && this.isLookingAt(session, surface)) this.reveal(key);
    }
  }

  isLookingAt({ agent, where }, surface) {
    if (!surface) return false;
    if (surface.app === 'Terminal') return Boolean(where.tty) && where.tty === surface.tty;
    if (surface.app !== 'VS Code' || !surface.editor) return false;
    const { view, area, shellPid } = surface.editor;
    if (view === agent) return true;
    // Typing or clicking in a file means they're not reading the agent.
    return area !== 'editor' && Boolean(shellPid) && (where.pids || []).includes(shellPid);
  }

  reveal(key) {
    const { agent, task, outcome, since, finishedAt } = this.sessions.get(key);
    this.sessions.get(key).status = 'checked';
    this.emit('agent.checked', { agent, task, outcome: outcome || 'Finished. The agent gave no closing message.', minutes: Math.round((finishedAt - since) / 60_000) });
  }

  /** Handed over and not checked yet. Whether it has finished stays private. */
  open() {
    return [...this.sessions.values()].filter((s) => s.status !== 'checked')
      .map(({ agent, task, since }) => ({ agent, task, since }));
  }
}
