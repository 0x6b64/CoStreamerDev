import { run, splitCommand } from './run.js';

/** Makes text pleasant to hear: no links, code marks or markdown. */
export function forSpeech(text) {
  return text.replace(/https?:\/\/\S+/g, 'a link').replace(/[`*_#]+/g, ' ').replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim();
}

export class Voice {
  constructor(getConfig) { this.getConfig = getConfig; }

  async speak(text) {
    const config = this.getConfig();
    const input = forSpeech(text);
    if (config.voice === 'off' || !input) return;
    this.stop();
    const controller = new AbortController();
    this.current = controller;
    const [program, ...args] = config.voice === 'say'
      ? ['say', '-r', String(config.voiceRate), ...(config.voiceName ? ['-v', config.voiceName] : []), '-f', '-']
      : splitCommand(config.voiceCommand);
    if (!program) throw new Error('Enter a voice command, or choose the Mac voice');
    try {
      await run(program, args, { input, signal: controller.signal, timeoutMs: 180_000 });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (this.current === controller) this.current = null;
    }
  }

  stop() { this.current?.abort(); this.current = null; }
}
