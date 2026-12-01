// Voz ou ruído? Detector de fala (Silero VAD, via sherpa-onnx) para o áudio ao vivo da gravação.
// Volume não serve: ventilador, ar-condicionado e o ruído de fundo do microfone também têm volume, e
// o app nunca percebia que a reunião tinha acabado. O Silero foi treinado para separar fala humana
// de ruído. Roda no processo separado de voz (voice-worker.js); aqui não há nada do Electron.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sherpa = require('sherpa-onnx-node');

export const RATE = 16000;
const WINDOW = 512; // 32 ms: o tamanho que o Silero analisa por vez

/** Um detector por fonte de áudio (microfone, som do sistema, cada saída de som no Linux). */
export class LiveVoice {
  constructor(model, { threshold = 0.5 } = {}) {
    this.model = model;
    this.threshold = threshold;
    this.vads = new Map(); // fonte → { vad, rest }
  }

  vadFor(key) {
    let v = this.vads.get(key);
    if (!v) {
      const vad = new sherpa.Vad(
        {
          sileroVad: { model: this.model, threshold: this.threshold, minSilenceDuration: 0.3, minSpeechDuration: 0.25, maxSpeechDuration: 20, windowSize: WINDOW },
          sampleRate: RATE,
          numThreads: 1,
        },
        30
      );
      v = { vad, rest: new Float32Array(0) };
      this.vads.set(key, v);
    }
    return v;
  }

  /** Recebe PCM 16 kHz mono (-1..1) e devolve quantos segundos dele tinham voz. */
  accept(key, samples) {
    const v = this.vadFor(key);
    const all = new Float32Array(v.rest.length + samples.length);
    all.set(v.rest);
    all.set(samples, v.rest.length);
    let voiced = 0;
    let i = 0;
    for (; i + WINDOW <= all.length; i += WINDOW) {
      v.vad.acceptWaveform(all.subarray(i, i + WINDOW));
      if (v.vad.isDetected()) voiced += WINDOW;
      while (!v.vad.isEmpty()) v.vad.pop(); // não guarda os trechos: só interessa "tem voz agora?"
    }
    v.rest = all.slice(i);
    return voiced / RATE;
  }
}
