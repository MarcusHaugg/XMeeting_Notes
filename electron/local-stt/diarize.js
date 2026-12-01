// Separação das vozes de uma trilha com o sherpa-onnx (roda dentro do worker, ou direto nos testes).
import { createRequire } from 'node:module';
import { decodePcm } from '../media.js';
import { finalTurns, mergeClusters } from '../speakers.js';
import { FRAME, speechParts, windowFrames, windowTimeMapper } from '../speech.js';

const require = createRequire(import.meta.url);
const sherpa = require('sherpa-onnx-node');
const RATE = 16000;

/**
 * Separa as vozes de uma trilha: [{ start, end, speaker }] no horário da reunião, com as pessoas
 * numeradas pela ordem em que falam (0, 1, 2...). Só os trechos com fala são analisados.
 */
export async function diarizeFile({ path, models, numThreads = 2 }) {
  const pcm = await decodePcm(path);
  const parts = speechParts(pcm);
  if (parts.length === 0) return [];
  const samples = new Float32Array(windowFrames(parts) * FRAME);
  let o = 0;
  for (const [a, b] of parts) for (let i = a * FRAME; i < b * FRAME; i++) samples[o++] = (pcm[i] ?? 0) / 32768;

  // Limite baixo de propósito: separa "a mais" (a mesma pessoa pode virar 2 ou 3 grupos) e depois
  // os grupos parecidos são juntados por mergeClusters, comparando a voz de cada grupo inteiro.
  const sd = new sherpa.OfflineSpeakerDiarization({
    segmentation: { pyannote: { model: models.segmentation }, numThreads },
    embedding: { model: models.embedding, numThreads },
    clustering: { numClusters: -1, threshold: 0.4 },
    minDurationOn: 0.3,
    minDurationOff: 0.5,
  });
  const raw = sd.process(samples);
  if (raw.length === 0) return [];

  // "Impressão de voz" de cada grupo, com até 60 s de fala dele.
  const extractor = new sherpa.SpeakerEmbeddingExtractor({ model: models.embedding, numThreads });
  const byCluster = new Map();
  for (const t of raw) byCluster.set(t.speaker, [...(byCluster.get(t.speaker) ?? []), t]);
  const clusters = [];
  for (const [id, list] of byCluster) {
    const pieces = [];
    let length = 0;
    for (const t of list) {
      const piece = samples.subarray(Math.floor(t.start * RATE), Math.floor(t.end * RATE)).subarray(0, 60 * RATE - length);
      pieces.push(piece);
      length += piece.length;
      if (length >= 60 * RATE) break;
    }
    const joined = new Float32Array(length);
    let k = 0;
    for (const p of pieces) {
      joined.set(p, k);
      k += p.length;
    }
    const seconds = list.reduce((sum, t) => sum + (t.end - t.start), 0);
    let vector = null;
    if (length >= RATE * 0.5) {
      const stream = extractor.createStream();
      stream.acceptWaveform({ samples: joined, sampleRate: RATE });
      stream.inputFinished();
      vector = Array.from(extractor.compute(stream, false)); // false: cópia (o Electron não aceita buffer externo)
    }
    clusters.push({ id, vector, seconds });
  }
  const toReal = windowTimeMapper(parts); // horário na trilha colada → horário da reunião
  const turns = raw.map((t) => ({ start: toReal(t.start), end: toReal(t.end), speaker: t.speaker }));
  return finalTurns(turns, mergeClusters(clusters));
}
