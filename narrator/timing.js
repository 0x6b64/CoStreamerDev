import { cameraTasks } from './camera.js';

// Decides when it's worth asking the model for a remark. Plain rules, no AI.
const MIN = 60_000;
export const RULES = {
  retryAfter: 45_000,      // wait between model calls that led to silence
  minGap: 60_000,          // quiet time after a remark, for ordinary news
  chatGap: 3_000,          // the same, before answering chat; speech takes time to generate
  chatRetry: 8_000,        // wait between model calls about chat
  replyGap: 8_000,         // the same, when the person has just told us something
  quietAfter: 4 * MIN,     // long silence: say something
  teaseAfter: 10 * MIN,    // off goal this long: tease once
  askAfter: 5 * MIN,       // still off goal after the tease: ask
  failures: 3,             // the same command failing this often is news
};

const has = (events, ...types) => events.some((e) => types.includes(e.type));
const toldUs = (events) => has(events, 'note', 'goal.added', 'goal.changed', 'goal.done');

export function sameFailure(events) {
  const finished = events.filter((e) => e.type === 'command.finished');
  const last = finished.at(-1);
  if (!last?.exitCode) return 0;
  let count = 0;
  for (const e of finished.toReversed()) {
    if (e.command !== last.command) continue;
    if (!e.exitCode) break;
    count += 1;
  }
  return count;
}

/** Returns { kind, must } or null. `must` means silence isn't an option. */
export function nextMoment(s, now, settings) {
  const work = workMoment(s, now, settings);
  const chat = s.chat && now - s.lastSpokenAt >= RULES.chatGap && now - s.lastChatCallAt >= RULES.chatRetry && !toldUs(s.fresh);
  // Chat goes first, but not twice in a row while there is work to talk about.
  if (chat && !(work && s.lastWasChat)) return { kind: 'chat', must: false };
  return work;
}

function workMoment(s, now, settings) {
  const sinceSpoken = now - s.lastSpokenAt;
  const sinceRemark = now - (s.lastRemarkAt ?? s.lastSpokenAt); // ignores answers to chat
  const sinceCall = now - s.lastCallAt;
  const { fresh } = s;

  if (sinceSpoken >= RULES.replyGap && sinceCall >= RULES.replyGap) {
    if (has(fresh, 'note')) return { kind: 'note', must: true };
    if (has(fresh, 'goal.added', 'goal.changed', 'goal.done')) return { kind: 'goal', must: true };
  }
  if (toldUs(fresh)) return null; // its turn comes first
  if (sinceSpoken < RULES.chatGap || sinceRemark < RULES.minGap || sinceCall < RULES.retryAfter) return null;

  const active = s.goals.some((g) => g.status === 'active');
  if (active && s.offGoalSince) {
    if (!s.teasedAt && now - s.offGoalSince >= RULES.teaseAfter) return { kind: 'drift.tease', must: true };
    if (s.teasedAt && !s.askedAt && now - s.teasedAt >= RULES.askAfter) return { kind: 'drift.ask', must: true };
  }
  if (has(fresh, 'agent.checked')) return { kind: 'agent', must: true };
  if (now - s.lastRecapAt >= settings.recapMinutes * MIN && s.eventsSinceRecap > 0) return { kind: 'recap', must: true };
  if (has(fresh, 'command.finished') && sameFailure(s.recent) === RULES.failures) return { kind: 'stuck', must: true };
  // Practice in front of the camera causes no events, so it is looked at on the interval.
  if (cameraTasks(s.goals).length && sinceRemark >= settings.everySeconds * 1000) {
    return { kind: 'camera', must: sinceRemark >= Math.max(RULES.quietAfter, settings.everySeconds * 1000) };
  }
  if (fresh.length && sinceRemark >= settings.everySeconds * 1000) {
    return { kind: 'steady', must: sinceRemark >= Math.max(RULES.quietAfter, settings.everySeconds * 1000) };
  }
  // Nothing at all has happened: fill the silence once, then leave it.
  if (!fresh.length && active && s.eventsSinceRecap > 0 && !s.filledQuiet && sinceSpoken >= Math.max(RULES.quietAfter, settings.everySeconds * 1000)) return { kind: 'quiet', must: true };
  return null;
}
