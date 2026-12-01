import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanText, formatTimestamp, mergeTranscript, transcriptToText } from '../electron/speech.js';

test('cleanText junta espaços e descarta trechos sem letras', () => {
  assert.equal(cleanText('  Bom   dia,\n pessoal. '), 'Bom dia, pessoal.');
  assert.equal(cleanText(' ... !! '), '');
  assert.equal(cleanText(''), '');
});

test('formatTimestamp', () => {
  assert.equal(formatTimestamp(0), '00:00:00');
  assert.equal(formatTimestamp(3725.9), '01:02:05');
  assert.equal(formatTimestamp(-3), '00:00:00');
});

test('mergeTranscript intercala Você e Outros pela ordem do tempo', () => {
  const merged = mergeTranscript([
    { track: 'mic', speaker: 'Você', segments: [{ start: 1, end: 2, text: 'Bom dia.' }, { start: 20, end: 22, text: 'Combinado.' }] },
    { track: 'system', speaker: 'Outros', segments: [{ start: 5, end: 8, text: 'Oi, tudo certo?' }] },
  ]);
  assert.deepEqual(merged.map((s) => s.speaker), ['Você', 'Outros', 'Você']);
  assert.match(transcriptToText(merged), /Você: Bom dia\./);
});

// ---- detector de fala: o limiar acompanha o volume da trilha ----
import { chunkPcm, planChunks, SAMPLE_RATE } from '../electron/speech.js';

/** PCM de teste: ruído de fundo leve e rajadas de "fala" (seno) com a amplitude dada, nos intervalos [início, fim] em segundos. */
function trilha({ duracao, rajadas, amplitude, ruido = 0.0002 }) {
  const pcm = new Int16Array(duracao * SAMPLE_RATE);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round((Math.random() * 2 - 1) * ruido * 32768);
  for (const [a, b] of rajadas) {
    for (let i = a * SAMPLE_RATE; i < b * SAMPLE_RATE; i++) pcm[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE) * amplitude * 32768);
  }
  return pcm;
}
const segundosComFala = (chunks) => chunks.flat().reduce((soma, [a, b]) => soma + ((b - a) * 0.03), 0);

test('trilha normal: as falas são achadas e o silêncio fica de fora', () => {
  const pcm = trilha({ duracao: 40, rajadas: [[5, 9], [20, 26]], amplitude: 0.3 });
  const falas = segundosComFala(planChunks(pcm));
  assert.ok(falas > 9 && falas < 16, `esperava ~10 s de fala (+folga), veio ${falas.toFixed(1)}`); // 4 s + 6 s mais as folgas de 0,4 s
});

test('trilha muito fraca (voz a ~-50 dB) não é mais descartada', () => {
  // amplitude 0,0045 ≈ RMS 0,0032 (-50 dB): abaixo do piso antigo de 0,006, que jogava tudo fora
  const pcm = trilha({ duracao: 40, rajadas: [[5, 9], [20, 26]], amplitude: 0.0045 });
  const falas = segundosComFala(planChunks(pcm));
  assert.ok(falas > 9 && falas < 16, `esperava ~10 s de fala (+folga), veio ${falas.toFixed(1)}`);
});

test('silêncio digital e ruído de fundo constante não viram fala', () => {
  assert.equal(planChunks(new Int16Array(30 * SAMPLE_RATE)).length, 0); // só zeros
  const ruido = trilha({ duracao: 30, rajadas: [], amplitude: 0, ruido: 0.004 }); // ventilador/chiado: ~ -48 dB, constante
  assert.equal(segundosComFala(planChunks(ruido)), 0);
});

test('chunkPcm sobe bastante uma fala fraca (e não toca em fala normal)', () => {
  const fraca = trilha({ duracao: 10, rajadas: [[1, 9]], amplitude: 0.02 });
  const partes = planChunks(fraca)[0];
  const pico = (pcm) => pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0) / 32768;
  assert.ok(pico(chunkPcm(fraca, partes)) > 0.4, 'fala a 0,02 de pico deveria subir para perto de 0,5');
  const normal = trilha({ duracao: 10, rajadas: [[1, 9]], amplitude: 0.5 });
  assert.ok(Math.abs(pico(chunkPcm(normal, planChunks(normal)[0])) - 0.5) < 0.02);
});
