import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FFMPEG, finalizeAudio } from '../electron/media.js';

const ffmpeg = (...args) => spawnSync(FFMPEG, ['-hide_banner', '-nostdin', ...args], { encoding: 'utf8' });
const maxVolume = (file) => Number(/max_volume: (-?[\d.]+) dB/.exec(ffmpeg('-i', file, '-af', 'volumedetect', '-f', 'null', '-').stderr)?.[1]);

test('áudio final: a trilha do sistema fraca fica audível (a outra pessoa não some na mistura)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xmeeting-media-'));
  try {
    // "Outros" fraco como uma fala a -38 dB de pico (rajadas de 1,2 s com pausas, 40 s) e microfone em silêncio.
    // O nivelador sobe o ganho aos poucos, então o teste precisa de um sinal que dure.
    const fala = "0.012*sin(2*PI*220*t)*lt(mod(t,3),1.2)";
    assert.equal(ffmpeg('-f', 'lavfi', '-i', `aevalsrc='${fala}':d=40:s=48000`, '-c:a', 'libopus', '-y', path.join(dir, 'system.webm')).status, 0);
    assert.equal(ffmpeg('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '40', '-c:a', 'libopus', '-y', path.join(dir, 'mic.webm')).status, 0);
    assert.ok(maxVolume(path.join(dir, 'system.webm')) < -30, 'o arquivo de teste deveria ser mesmo bem fraco');
    await finalizeAudio(dir);
    const depois = maxVolume(path.join(dir, 'audio.m4a'));
    assert.ok(depois > -15, `o pico do áudio final deveria subir de -38 dB para acima de -15 dB; veio ${depois} dB`);
    assert.ok(depois <= 0, 'sem estourar');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
