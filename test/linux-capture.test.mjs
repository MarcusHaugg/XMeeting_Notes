import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { FFMPEG } from '../electron/media.js';

// Sem um Linux de verdade por aqui: "pactl" e "parec" falsos, que leem a lista de saídas de um
// arquivo (o teste muda a lista no meio da gravação) e tocam fala (220 Hz em rajadas) nas saídas
// cujo nome tem "fone", e silêncio nas outras.
let dir;
let sinksFile;
let capture;

const write = (file, text) => {
  fs.writeFileSync(file, text);
  fs.chmodSync(file, 0o755);
};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmeeting-linux-'));
  sinksFile = path.join(dir, 'sinks.txt');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  write(
    path.join(bin, 'pactl'),
    `#!/bin/sh\nif [ "$1" = info ]; then echo "Server Name: PulseAudio (on PipeWire 1.0.5)"; exit 0; fi\ncat "${sinksFile}"\n`
  );
  // parec -d <saída>.monitor ... : gera PCM s16le 16 kHz mono em tempo real (-re) até ser encerrado.
  write(
    path.join(bin, 'parec'),
    `#!/bin/sh
[ "$1" = --version ] && exit 0
case "$2" in
  *fone*) SRC="aevalsrc='0.3*sin(2*PI*220*t)*lt(mod(t,2),1.2)':s=16000:d=60" ;;
  *) SRC="anullsrc=r=16000:cl=mono" ;;
esac
exec "${FFMPEG}" -hide_banner -loglevel error -re -f lavfi -i "$SRC" -t 60 -f s16le -ac 1 -ar 16000 pipe:1
`
  );
  process.env.XMEETING_PACTL = path.join(bin, 'pactl');
  process.env.XMEETING_PAREC = path.join(bin, 'parec');
  capture = await import('../electron/linux-capture.js'); // lê os caminhos ao carregar
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const sinkLine = (i, name) => `${i}\t${name}\tPipeWire\ts16le 2ch 48000Hz\tRUNNING`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('lista de saídas do "pactl list short sinks"', () => {
  assert.deepEqual(capture.parseSinks(`${sinkLine(55, 'alsa_output.pci.analog-stereo')}\n${sinkLine(60, 'bluez_output.AA_BB.1')}\n`), [
    'alsa_output.pci.analog-stereo',
    'bluez_output.AA_BB.1',
  ]);
  assert.deepEqual(capture.parseSinks(''), []);
});

test('grava todas as saídas, acompanha o fone trocando de perfil e fica com a captura que ouviu a chamada', async () => {
  assert.equal(capture.linuxCaptureProblem(), null);
  const meeting = path.join(dir, 'reuniao');
  fs.mkdirSync(meeting);
  // O Chromium entregou uma trilha muda (o caso real do Linux com fone Bluetooth).
  assert.equal(spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '7', '-c:a', 'libopus', '-y', path.join(meeting, 'system.webm')]).status, 0);

  // Começa com o fone em alta qualidade (A2DP) e o HDMI parado.
  fs.writeFileSync(sinksFile, `${sinkLine(1, 'alsa_output.hdmi-stereo')}\n${sinkLine(2, 'bluez_output.fone.a2dp-sink')}\n`);
  let maxLevel = 0;
  const rec = new capture.SinkMonitorCapture(meeting, { onLevel: (l) => (maxLevel = Math.max(maxLevel, l)) });
  await rec.start();
  await wait(3000);
  // O microfone do fone liga: o Bluetooth troca de perfil e a saída muda de nome.
  fs.writeFileSync(sinksFile, `${sinkLine(1, 'alsa_output.hdmi-stereo')}\n${sinkLine(3, 'bluez_output.fone.handsfree')}\n`);
  await wait(3500);
  await rec.stop();

  const manifest = JSON.parse(fs.readFileSync(path.join(meeting, capture.MANIFEST), 'utf8'));
  assert.deepEqual(
    manifest.entries.map((e) => e.sink),
    ['alsa_output.hdmi-stereo', 'bluez_output.fone.a2dp-sink', 'bluez_output.fone.handsfree']
  );
  assert.ok(manifest.entries[2].offsetMs >= 2900, 'a saída nova entra no horário certo da reunião');
  assert.ok(maxLevel > 0.1, `o medidor ao vivo deveria mostrar o som da chamada (veio ${maxLevel})`);

  const pick = await capture.adoptBestSystemTrack(meeting);
  assert.equal(pick.source, 'native');
  assert.equal(pick.chromiumSec, 0);
  assert.ok(pick.nativeSec >= 3, `deveria ter achado a fala dos dois perfis do fone (veio ${pick.nativeSec} s)`);
  // A captura própria virou a trilha "Outros"; a do Chromium ficou guardada; os pedaços foram apagados.
  const files = fs.readdirSync(meeting).sort();
  assert.deepEqual(files, ['system-chromium.webm', 'system.webm']);
});

test('sem captura própria (outros sistemas), não mexe em nada', async () => {
  const meeting = path.join(dir, 'vazia');
  fs.mkdirSync(meeting);
  assert.equal(await capture.adoptBestSystemTrack(meeting), null);
  assert.deepEqual(fs.readdirSync(meeting), []);
});
