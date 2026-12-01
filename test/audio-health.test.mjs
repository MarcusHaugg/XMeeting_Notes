import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audioProblem, cleanAudioStats } from '../electron/audio-health.js';

const stats = (seconds, mic, system, systemSource = 'loopback') => cleanAudioStats({ seconds, systemSource, mic, system }, 'linux');

test('só a sua voz gravada numa reunião longa: trilha do sistema muda (o caso do Linux)', () => {
  assert.equal(audioProblem(stats(1800, { peak: 0.4, activeSec: 500 }, { peak: 0, activeSec: 0 })), 'system-silent');
});

test('reunião normal, com as duas trilhas com som: sem problema', () => {
  assert.equal(audioProblem(stats(1800, { peak: 0.4, activeSec: 500 }, { peak: 0.1, activeSec: 700 })), null);
});

test('reunião curta ou sem você falar não gera alarme falso', () => {
  assert.equal(audioProblem(stats(30, { peak: 0.4, activeSec: 10 }, { peak: 0, activeSec: 0 })), null); // curta demais
  assert.equal(audioProblem(stats(600, { peak: 0.01, activeSec: 5 }, { peak: 0, activeSec: 0 })), null); // ninguém falou: não dá para saber
});

test('só microfone gravado (sem trilha do sistema) não é "trilha muda"', () => {
  assert.equal(audioProblem(stats(1800, { peak: 0.4, activeSec: 500 }, null, 'none')), null);
});

test('microfone mudo com a chamada tocando, e as duas mudas', () => {
  assert.equal(audioProblem(stats(1800, { peak: 0, activeSec: 0 }, { peak: 0.1, activeSec: 700 })), 'mic-silent');
  assert.equal(audioProblem(stats(1800, { peak: 0, activeSec: 0 }, { peak: 0, activeSec: 0 })), 'all-silent');
});

test('cleanAudioStats não confia no formato que veio da interface', () => {
  assert.equal(cleanAudioStats(null), null);
  assert.equal(cleanAudioStats({ mic: 'x', system: 5 }), null);
  const s = cleanAudioStats({ seconds: 'abc', systemSource: 'qualquer', mic: { peak: 9, activeSec: -4 }, system: { peak: 'x', activeSec: Infinity } }, 'darwin');
  assert.deepEqual(s, { platform: 'darwin', seconds: 0, systemSource: 'none', mic: { peak: 1, activeSec: 0 }, system: { peak: 0, activeSec: 0 } });
});
