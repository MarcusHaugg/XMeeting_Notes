import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { finalTurns, mergeClusters, participantName, speakerAt, speakerChanges, speakerDuring } from '../electron/speakers.js';
import { FFMPEG } from '../electron/media.js';
import { planChunks } from '../electron/speech.js';

const vec = (...xs) => xs;

test('junta os grupos da mesma pessoa e mantém pessoas diferentes separadas', () => {
  // A e A2 = a mesma voz em tons diferentes (cosseno ~0,9); B = outra pessoa; ruido = 1 s.
  const clusters = [
    { id: 0, vector: vec(1, 0, 0), seconds: 40 },
    { id: 1, vector: vec(0.1, 1, 0), seconds: 30 },
    { id: 2, vector: vec(0.9, 0.3, 0.1), seconds: 20 },
    { id: 3, vector: vec(0.2, 0.1, 1), seconds: 1 },
  ];
  const m = mergeClusters(clusters);
  assert.equal(m.get(2), m.get(0), 'A2 junta com A');
  assert.notEqual(m.get(1), m.get(0), 'B continua outra pessoa');
  assert.ok([m.get(0), m.get(1)].includes(m.get(3)), 'o grupo minúsculo vai para um grupo grande');
});

test('numera as pessoas pela ordem em que falam e une turnos seguidos', () => {
  const turns = finalTurns(
    [
      { start: 10, end: 12, speaker: 7 },
      { start: 0, end: 5, speaker: 3 },
      { start: 5.5, end: 8, speaker: 9 }, // mesmo grupo do 3 depois de juntar
      { start: 13, end: 15, speaker: 3 },
    ],
    new Map([[9, 3]])
  );
  assert.deepEqual(turns, [
    { start: 0, end: 8, speaker: 0 },
    { start: 10, end: 12, speaker: 1 },
    { start: 13, end: 15, speaker: 0 },
  ]);
  assert.deepEqual(speakerChanges(turns), [9, 12.5]);
  assert.equal(speakerAt(turns, 11), 1);
  assert.equal(speakerAt(turns, 8.5), 0, 'no silêncio, vale quem estava mais perto');
  assert.equal(speakerAt(turns, 9.6), 1);
  assert.equal(speakerAt(turns, 40), null);
  assert.equal(speakerDuring(turns, 7, 11.5), 1);
  assert.equal(participantName(0), 'Participante 1');
});

test('partes da OpenAI não atravessam a troca de pessoa', () => {
  // 20 s de "fala" (rajadas de 1,7 s com pausas curtas de 0,3 s); a pessoa muda em 8 s e em 15 s.
  const pcm = new Int16Array(16000 * 20);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / 16000;
    pcm[i] = t % 2 < 1.7 ? Math.round(8000 * Math.sin(2 * Math.PI * 220 * t)) : 0;
  }
  const toSec = (f) => (f * 480) / 16000;
  const chunks = planChunks(pcm, 28, [8, 15]);
  assert.equal(chunks.length, 3);
  const limites = chunks.map((c) => [toSec(c[0][0]), toSec(c.at(-1)[1])]);
  const perto = (a, b) => Math.abs(a - b) <= 0.06; // frames de 30 ms
  [[0, 8], [8, 15], [15, 20]].forEach(([a, b], i) => assert.ok(perto(limites[i][0], a) && perto(limites[i][1], b), `parte ${i}: ${limites[i]}`));
  assert.equal(planChunks(pcm, 28).length, 1, 'sem cortes, uma parte só');
});

// Separação de verdade (sherpa-onnx): uma conversa com 3 vozes, em qualidade de chamada (Opus
// 16 kbit/s, banda de telefone, ruído). Limite conhecido: duas vozes muito parecidas numa ligação
// ruim podem virar uma pessoa só (Luciana e Joana, as duas vozes femininas, se juntam ~1 em 4 vezes). Precisa do "say" do macOS e dos modelos baixados em
// dist/diar (ou XMEETING_DIAR_MODELS); fora disso o teste é pulado.
const modelsDir = process.env.XMEETING_DIAR_MODELS || path.resolve('dist/diar');
const models = {
  segmentation: path.join(modelsDir, 'sherpa-onnx-pyannote-segmentation-3-0/model.int8.onnx'),
  embedding: path.join(modelsDir, 'campplus.onnx'),
};
const canRun = process.platform === 'darwin' && Object.values(models).every((f) => fs.existsSync(f));

test('separa 3 pessoas numa chamada e acerta quem falou cada frase', { skip: !canRun && 'precisa do macOS (say) e dos modelos em dist/diar' }, async () => {
  const { diarizeFile } = await import('../electron/local-stt/diarize.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmeeting-vozes-'));
  try {
    const falas = [
      ['Luciana', 'Bom dia pessoal, obrigado por entrarem na reunião de alinhamento do projeto.'],
      ['Reed', 'Bom dia. Eu queria começar falando do cronograma da implantação, porque ficou apertado.'],
      ['Rocko', 'Concordo, a equipe financeira ainda não recebeu os acessos ao sistema novo.'],
      ['Luciana', 'Certo, eu vou verificar isso com o suporte ainda hoje e mando um retorno por e-mail.'],
      ['Reed', 'Outra coisa importante é a migração dos dados antigos, que perdemos parte do histórico.'],
      ['Rocko', 'Sim, precisamos recuperar pelo menos os últimos dois anos de lançamentos.'],
      ['Reed', 'Eu consigo exportar a planilha de compras até sexta feira.'],
      ['Luciana', 'Perfeito, então fica combinado: sexta a planilha, e segunda a gente revisa junto.'],
      ['Rocko', 'Só lembrando que o fechamento do mês é dia trinta, não podemos atrasar.'],
    ];
    const pcm = [];
    const verdade = [];
    let t = 0;
    falas.forEach(([voz, texto], i) => {
      const aiff = path.join(dir, `${i}.aiff`);
      execFileSync('say', ['-v', voz, '-o', aiff, texto]);
      const raw = execFileSync(FFMPEG, ['-nostdin', '-loglevel', 'error', '-i', aiff, '-ar', '16000', '-ac', '1', '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 26 });
      verdade.push({ voz, start: t, end: t + raw.length / 32000 });
      pcm.push(raw, Buffer.alloc(16000));
      t += raw.length / 32000 + 0.5;
    });
    fs.writeFileSync(path.join(dir, 'conversa.raw'), Buffer.concat(pcm));
    const chamada = path.join(dir, 'system.webm');
    const r = spawnSync(FFMPEG, [
      '-nostdin', '-loglevel', 'error', '-f', 's16le', '-ar', '16000', '-ac', '1', '-i', path.join(dir, 'conversa.raw'),
      '-f', 'lavfi', '-i', 'anoisesrc=c=pink:a=0.01:r=16000:seed=7',
      '-filter_complex', '[0:a]volume=0.5[v];[v][1:a]amix=inputs=2:duration=first:normalize=0,aresample=8000,aresample=16000',
      '-c:a', 'libopus', '-b:a', '16k', '-y', chamada,
    ]);
    assert.equal(r.status, 0, String(r.stderr));

    const turns = await diarizeFile({ path: chamada, models });
    const quem = verdade.map((v) => speakerDuring(turns, v.start, v.end));
    const porVoz = new Map();
    verdade.forEach((v, i) => porVoz.set(v.voz, [...(porVoz.get(v.voz) ?? []), quem[i]]));
    for (const [voz, ids] of porVoz) assert.equal(new Set(ids).size, 1, `${voz} deveria ser sempre a mesma pessoa: ${ids}`);
    const ids = [...porVoz.values()].map((x) => x[0]);
    assert.equal(new Set(ids).size, 3, `deveriam ser 3 pessoas diferentes: ${ids}`);
    assert.deepEqual(ids, [0, 1, 2], 'numeradas pela ordem em que falam');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
