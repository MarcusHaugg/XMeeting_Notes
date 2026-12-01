import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FFMPEG } from '../electron/media.js';
import { LiveVoice } from '../electron/voice-activity.js';

// O detector de voz que decide se a reunião ficou em silêncio: ruído de fundo NÃO pode contar
// como conversa (senão a gravação nunca para), e fala, mesmo baixa ou com ruído, tem que contar.
const MODEL = path.resolve('electron/models/silero_vad.onnx');
const pcm = (args) => {
  const b = execFileSync(FFMPEG, ['-nostdin', '-loglevel', 'error', ...args, '-ar', '16000', '-ac', '1', '-f', 'f32le', 'pipe:1'], { maxBuffer: 1 << 28 });
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
};
const voiced = (lv, key, s) => {
  let v = 0;
  for (let i = 0; i < s.length; i += 8000) v += lv.accept(key, s.subarray(i, i + 8000)); // blocos de 0,5 s, como ao vivo
  return v;
};

test('ruído de fundo não conta como voz', () => {
  const lv = new LiveVoice(MODEL);
  const ruidos = {
    chiado: ['-f', 'lavfi', '-i', 'anoisesrc=c=pink:a=0.03:r=16000', '-t', '20'],
    ventilador: ['-f', 'lavfi', '-i', 'anoisesrc=c=brown:a=0.3:r=16000', '-t', '20'],
    'ruído branco alto': ['-f', 'lavfi', '-i', 'anoisesrc=c=white:a=0.2:r=16000', '-t', '20'],
    'zumbido elétrico': ['-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*60*t)+0.1*sin(2*PI*120*t)':s=16000:d=20"],
  };
  for (const [nome, args] of Object.entries(ruidos)) assert.ok(voiced(lv, nome, pcm(args)) < 1, `${nome} contou como voz`);
  // Teclado: estalos curtos em intervalos irregulares, com chiado.
  const teclado = new Float32Array(16000 * 20);
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let t = 0.1; t < 19.9; t += 0.08 + rnd() * 0.25) {
    const a = Math.floor(t * 16000);
    for (let i = 0; i < 160; i++) teclado[a + i] += (rnd() * 2 - 1) * 0.4 * Math.exp(-i / 25);
  }
  for (let i = 0; i < teclado.length; i++) teclado[i] += (rnd() * 2 - 1) * 0.002;
  assert.ok(voiced(lv, 'teclado', teclado) < 1, 'teclado contou como voz');
});

test('fala conta como voz, mesmo baixa, com ruído ou em qualidade de telefone', { skip: process.platform !== 'darwin' && 'precisa do "say" do macOS' }, () => {
  const aiff = path.join(os.tmpdir(), `xmeeting-fala-${process.pid}.aiff`);
  execFileSync('say', ['-v', 'Luciana', '-o', aiff, 'Bom dia pessoal, obrigado por entrarem na reunião. Eu queria começar falando do cronograma da implantação, porque ficou apertado.']);
  const lv = new LiveVoice(MODEL);
  const casos = {
    fala: ['-i', aiff],
    'fala + ventilador': ['-i', aiff, '-f', 'lavfi', '-i', 'anoisesrc=c=brown:a=0.1:r=16000', '-filter_complex', '[0:a]aresample=16000[f];[f][1:a]amix=inputs=2:duration=first:normalize=0'],
    'fala baixa (-40 dB) + chiado': ['-i', aiff, '-f', 'lavfi', '-i', 'anoisesrc=c=pink:a=0.003:r=16000', '-filter_complex', '[0:a]aresample=16000,volume=0.02[f];[f][1:a]amix=inputs=2:duration=first:normalize=0'],
    'telefone (8 kHz)': ['-i', aiff, '-af', 'aresample=8000,aresample=16000'],
  };
  for (const [nome, args] of Object.entries(casos)) {
    const s = pcm(args);
    const v = voiced(lv, nome, s);
    assert.ok(v > (s.length / 16000) * 0.75, `${nome}: só ${v.toFixed(1)} s de voz em ${(s.length / 16000).toFixed(1)} s`);
  }
});
