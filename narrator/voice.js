import { run, splitCommand } from './run.js';
import { speakWithVoicebox } from './voicebox.js';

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
    try {
      if (config.voice === 'voicebox') return await speakWithVoicebox(input, config, controller.signal);
      const [program, ...args] = config.voice === 'say'
        ? ['say', '-r', String(config.voiceRate), ...(config.voiceName ? ['-v', config.voiceName] : []), '-f', '-']
        : splitCommand(config.voiceCommand);
      if (!program) throw new Error('Enter a voice command, or choose the Mac voice');
      await run(program, args, { input, signal: controller.signal, timeoutMs: 180_000 });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (this.current === controller) this.current = null;
    }
  }

  stop() { this.current?.abort(); this.current = null; }
}
