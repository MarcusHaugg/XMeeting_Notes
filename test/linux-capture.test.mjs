import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { FFMPEG } from '../electron/media.js';

// Sem um Linux de verdade por aqui: "pactl" e "parec" falsos, que leem a lista de saídas de um
// (O pactl falso responde em português, como num Linux em português, a não ser com LC_ALL=C.)
// arquivo (o teste muda a lista no meio da gravação) e tocam fala (220 Hz em rajadas) nas saídas
// cujo nome tem "fone", e silêncio nas outras.
let dir;
let sinksFile;
let streamsFile;
let capture;

const write = (file, text) => {
  fs.writeFileSync(file, text);
  fs.chmodSync(file, 0o755);
};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmeeting-linux-'));
  sinksFile = path.join(dir, 'sinks.txt');
  streamsFile = path.join(dir, 'streams.txt');
  fs.writeFileSync(streamsFile, '');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  write(
    path.join(bin, 'pactl'),
    `#!/bin/sh\nif [ "$1" = subscribe ]; then exec sleep 3600; fi\nif [ "$1" = info ]; then echo "Server Name: PulseAudio (on PipeWire 1.0.5)"; exit 0; fi\nif [ "$2" = sink-inputs ]; then if [ "$LC_ALL" = C ]; then cat "${streamsFile}"; else sed -e "s/^Sink Input #/Entrada do destino #/" -e "s/Sink:/Destino:/" -e "s/Mute: no/Mudo: não/" "${streamsFile}"; fi; exit 0; fi\ncat "${sinksFile}"\n`
  );
  // parec -d <saída>.monitor | --monitor-stream=<n> ... : gera PCM s16le 16 kHz mono em tempo real.
  // Saída com "fone" = a chamada, mas com o volume do fone em 1% do normal (-40 dB), como no PulseAudio
  // com o fone Bluetooth baixo; com "silencio" no nome do arquivo de controle, a saída fica muda.
  // Programa 7 = o Chrome com o Meet, no volume normal; outros programas = silêncio.
  write(
    path.join(bin, 'parec'),
    `#!/bin/sh
[ "$1" = --version ] && exit 0
FALA="0.3*sin(2*PI*220*t)*lt(mod(t,2),1.2)"
case "$*" in
  *--monitor-stream=7*) SRC="aevalsrc='$FALA':s=16000:d=60" ;;
  *fone*) SRC="aevalsrc='0.01*$FALA':s=16000:d=60" ;;
  *baixinho*) SRC="aevalsrc='0.001*$FALA':s=16000:d=60" ;;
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
  // Pela saída, com o fone baixo, o medidor ao vivo mexe pouco (o "quase parado" visto no Linux);
  // a trilha gravada é nivelada no fim (abaixo).
  assert.ok(maxLevel > 0.001, `o medidor ao vivo deveria mostrar algum som da chamada (veio ${maxLevel})`);

  const pick = await capture.adoptBestSystemTrack(meeting);
  assert.equal(pick.source, 'native');
  assert.equal(pick.via, 'sink', 'sem programa tocando, vale a captura por saída');
  assert.equal(pick.chromiumSec, 0);
  assert.ok(pick.nativeSec >= 3, `deveria ter achado a fala dos dois perfis do fone (veio ${pick.nativeSec} s)`);
  // O fone estava com volume baixo (-40 dB): a trilha foi nivelada.
  assert.ok(pick.boostDb >= 30, `deveria ter subido o volume (subiu ${pick.boostDb} dB, pico ${pick.peakDb} dB)`);
  const depois = spawnSync(FFMPEG, ['-hide_banner', '-nostdin', '-i', path.join(meeting, 'system.webm'), '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const max = Number(/max_volume: (-?[\d.]+) dB/.exec(depois)?.[1]);
  assert.ok(max > -10, `depois de nivelar, o pico deveria ficar perto de -3 dB (ficou ${max} dB)`);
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

const streamBlock = (index, sink, app, pid) =>
  `Sink Input #${index}\n\tDriver: protocol-native.c\n\tSink: ${sink}\n\tMute: no\n\tVolume: front-left: 65536 / 100% / 0,00 dB\n\tProperties:\n\t\tapplication.name = "${app}"\n\t\tapplication.process.id = "${pid}"\n`;

test('grava direto o programa da chamada (não depende do volume do fone) e deixa o próprio XMeeting de fora', async () => {
  const meeting = path.join(dir, 'por-programa');
  fs.mkdirSync(meeting);
  fs.writeFileSync(sinksFile, `${sinkLine(1, 'alsa_output.hdmi-stereo')}\n${sinkLine(2, 'bluez_output.fone.a2dp-sink')}\n`);
  fs.writeFileSync(streamsFile, streamBlock(7, 2, 'Google Chrome', 99999) + streamBlock(8, 1, 'XMeeting Notes', 99998) + streamBlock(9, 1, 'Som do sistema', process.pid));
  const rec = new capture.SinkMonitorCapture(meeting);
  await rec.start();
  await wait(4000);
  await rec.stop();
  const manifest = JSON.parse(fs.readFileSync(path.join(meeting, capture.MANIFEST), 'utf8'));
  const streams = manifest.entries.filter((e) => e.kind === 'stream').map((e) => e.app);
  assert.deepEqual(streams, ['Google Chrome'], 'só o Chrome: o XMeeting (pelo nome e pelo processo) fica de fora');
  const pick = await capture.adoptBestSystemTrack(meeting);
  assert.equal(pick.source, 'native');
  assert.equal(pick.via, 'stream', 'ficou com a gravação direto do programa');
  assert.ok(pick.streamSec >= 2 && pick.peakDb > -15, `por programa: ${pick.streamSec} s, pico ${pick.peakDb} dB`);
  assert.ok(pick.boostDb <= 10, 'veio no volume normal: quase sem ganho');
  fs.writeFileSync(streamsFile, '');
});

test('o próprio app fica de fora mesmo com outro nome (pelos processos dele)', () => {
  const own = new Set([10, 11]);
  const inputs = capture.parseSinkInputs(streamBlock(1, 1, 'Chromium', 11) + streamBlock(2, 1, 'Zoom', 500) + streamBlock(3, 1, 'xmeeting-notes', 600));
  assert.deepEqual(capture.otherStreams(inputs, own).map((i) => i.app), ['Zoom']);
});

test('o navegador aberto pelo app (clicar em "Entrar") não é confundido com o próprio app', () => {
  const exe = { 100: '/opt/XMeeting Notes/xmeeting-notes', 101: '/opt/XMeeting Notes/xmeeting-notes', 104: '/opt/XMeeting Notes/xmeeting-notes', 102: '/usr/bin/dash', 103: '/opt/google/chrome/chrome', 105: '/opt/google/chrome/chrome', 106: '/usr/bin/parec' };
  // 100 = o app; 101 = janela; 104 = áudio do app; 102 = xdg-open; 103 = Chrome aberto por ele; 105 = áudio do Chrome
  const pairs = [[101, 100], [102, 100], [103, 102], [104, 101], [105, 103], [106, 100]];
  const own = capture.ownProcessTree(pairs, 100, (pid) => exe[pid] ?? null);
  assert.deepEqual([...own].sort(), [100, 101, 104]);
  const inputs = capture.parseSinkInputs(streamBlock(1, 1, 'Google Chrome', 105) + streamBlock(2, 1, 'Chromium', 104));
  assert.deepEqual(capture.otherStreams(inputs, own).map((i) => i.app), ['Google Chrome']);
});

test('fone com volume bem baixo e sem gravação por programa: a chamada não é descartada', async () => {
  const meeting = path.join(dir, 'muito-baixo');
  fs.mkdirSync(meeting);
  assert.equal(spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '5', '-c:a', 'libopus', '-y', path.join(meeting, 'system.webm')]).status, 0);
  fs.writeFileSync(streamsFile, '');
  fs.writeFileSync(sinksFile, `${sinkLine(1, 'alsa_output.hdmi-stereo')}\n${sinkLine(2, 'bluez_output.baixinho.a2dp-sink')}\n`);
  const rec = new capture.SinkMonitorCapture(meeting);
  await rec.start();
  await wait(4500);
  await rec.stop();
  const pick = await capture.adoptBestSystemTrack(meeting);
  assert.equal(pick.source, 'native', `ficou com o Chromium mudo (pico ${pick.peakDb} dB, fala ${pick.nativeSec} s)`);
  assert.ok(pick.peakDb < -55, `a gravação deveria ter saído bem baixa (pico ${pick.peakDb} dB)`);
  assert.ok(pick.nativeSec >= 2 && pick.boostDb >= 45, `fala ${pick.nativeSec} s, ganho ${pick.boostDb} dB`);
});

test('lista de programas do pactl em português (Linux em português)', () => {
  const pt = 'Entrada do destino #12\n\tDriver: PipeWire\n\tDestino: 48\n\tMudo: não\n\tPropriedades:\n\t\tapplication.name = "Google Chrome"\n\t\tapplication.process.id = "4725"\n\t\tapplication.process.binary = "chrome"\n';
  const [chrome] = capture.parseSinkInputs(pt);
  assert.equal(chrome.index, 12);
  assert.equal(chrome.app, 'Google Chrome');
  assert.equal(chrome.pid, 4725);
});
