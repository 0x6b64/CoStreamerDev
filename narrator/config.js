import { jsonStore } from '../shared/home.js';
import { HttpError } from '../shared/http.js';

export const TONES = ['friendly', 'sarcastic', 'impatient', 'angry'];
export const MODELS = ['claude', 'codex', 'agy', 'http', 'command'];
export const CONTEXT_SIZES = { small: 500, medium: 1500, large: 5000 };

const FIELDS = {
  tone: { value: 'friendly', oneOf: TONES },
  everySeconds: { value: 150, min: 10, max: 900 },
  recapMinutes: { value: 30, min: 5, max: 180 },
  contextSize: { value: 'medium', oneOf: Object.keys(CONTEXT_SIZES) },
  model: { value: 'claude', oneOf: MODELS },
  modelName: { value: '' },
  modelUrl: { value: 'http://127.0.0.1:11434/v1' },
  modelKeyVariable: { value: '' },
  modelCommand: { value: '' },
  voice: { value: 'say', oneOf: ['say', 'voicebox', 'command', 'off'] },
  voiceName: { value: 'Daniel' },
  voiceRate: { value: 200, min: 90, max: 360 },
  voiceCommand: { value: '' },
  voiceboxUrl: { value: 'http://127.0.0.1:17493' },
  voiceboxProfile: { value: 'vivian' },
};
const DEFAULTS = Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, f.value]));

export function narratorConfig() {
  const store = jsonStore('narrator.json', DEFAULTS);
  return {
    get: store.get,
    update(patch) {
      const next = { ...store.get() };
      for (const [key, value] of Object.entries(patch || {})) {
        const field = FIELDS[key];
        if (!field || typeof value !== typeof field.value) throw new HttpError(400, `Wrong setting: ${key}`);
        if (field.oneOf && !field.oneOf.includes(value)) throw new HttpError(400, `${key} can't be "${value}"`);
        if (field.min !== undefined && !(value >= field.min && value <= field.max)) throw new HttpError(400, `Choose a number from ${field.min} to ${field.max}`);
        next[key] = value;
      }
      return store.set(next);
    },
  };
}
