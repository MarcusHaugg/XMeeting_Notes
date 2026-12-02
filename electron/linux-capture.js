// Linux: captura própria do som das outras pessoas, sem depender do Chromium.
//
// O "loopback" do Chromium no Linux só grava a saída de áudio PADRÃO. Com fone Bluetooth/USB (o
// normal em reunião online) a chamada costuma tocar em outra saída, ou a saída muda no meio (o
// Bluetooth troca de perfil quando o microfone do fone liga), e a trilha "Outros" saía muda.
// Aqui gravamos o "monitor" (o que está tocando) de TODAS as saídas do PulseAudio/PipeWire com o
// parec, conferindo a lista a cada 1,5 s: saída nova entra, saída que sumiu sai. Cada saída vira um
// arquivo Opus; no fim, eles são misturados no lugar certo do tempo (system-native.webm) e o app usa
// a captura que mais ouviu fala (esta ou a do Chromium).
//
// Precisa de "pactl" e "parec" (pacote pulseaudio-utils; funciona também com PipeWire).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { decodePcm, FFMPEG } from './media.js';
import { speechSeconds } from './speech.js';

export const RATE = 16000; // fala; a transcrição usa 16 kHz
export const MANIFEST = 'system-native.json';
export const MIXED = 'system-native.webm';
const POLL_MS = 1500;
const MAX_SINKS = 8;

const sh = { pactl: process.env.XMEETING_PACTL || 'pactl', parec: process.env.XMEETING_PAREC || 'parec' };

/** O computador tem o que é preciso? Devolve null se sim, ou o motivo em português. */
export function linuxCaptureProblem() {
  const ok = (cmd, args) => {
    const r = spawnSync(cmd, args, { timeout: 3000, encoding: 'utf8' });
    return !r.error && r.status === 0;
  };
  if (!ok(sh.pactl, ['info'])) return 'O app não encontrou o "pactl" (PulseAudio/PipeWire). Instale o pacote pulseaudio-utils.';
  if (!ok(sh.parec, ['--version'])) return 'O app não encontrou o "parec". Instale o pacote pulseaudio-utils.';
  return null;
}

const runText = (cmd, args) =>
  new Promise((resolve) => {
    const proc = spawn(cmd, args);
    let out = '';
    proc.stdout.on('data', (d) => (out += d));
    proc.on('error', () => resolve(null));
    proc.on('close', (code) => resolve(code === 0 ? out : null));
  });

/**
 * "pactl list sink-inputs" → programas tocando som agora: [{ index, sink, app, mute, volume }].
 * (sink = número da saída; o nome vem de "pactl list short sinks".)
 */
export function parseSinkInputs(text) {
  const out = [];
  let cur = null;
  for (const line of String(text).split('\n')) {
    const head = /^Sink Input #(\d+)/.exec(line);
    if (head) {
      cur = { index: Number(head[1]), sink: null, app: null, mute: false, volume: null };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const t = line.trim();
    let m;
    if ((m = /^Sink: (\d+)/.exec(t))) cur.sink = Number(m[1]);
    else if ((m = /^Mute: (\w+)/.exec(t))) cur.mute = m[1] === 'yes';
    else if ((m = /^Volume: .*?(\d+)%/.exec(t))) cur.volume = Number(m[1]);
    else if ((m = /^application\.name = "(.*)"/.exec(t))) cur.app = m[1];
  }
  return out;
}

/** Retrato do som do Linux, para o teste de áudio e para diagnosticar uma reunião. */
export async function linuxAudioInfo() {
  const info = await runText(sh.pactl, ['info']);
  const shortSinks = (await runText(sh.pactl, ['list', 'short', 'sinks'])) ?? '';
  const inputs = parseSinkInputs((await runText(sh.pactl, ['list', 'sink-inputs'])) ?? '');
  const sinkById = new Map(shortSinks.split('\n').filter(Boolean).map((l) => l.split('\t')).map(([id, name, , , state]) => [Number(id), { name, state }]));
  const field = (name) => new RegExp(`^${name}: (.*)$`, 'm').exec(info ?? '')?.[1]?.trim() ?? null;
  return {
    session: process.env.XDG_SESSION_TYPE || null,
    server: field('Server Name'),
    defaultSink: field('Default Sink'),
    sinks: [...sinkById.values()],
    playing: inputs.map((i) => ({ app: i.app, sink: sinkById.get(i.sink)?.name ?? i.sink, mute: i.mute, volume: i.volume })),
    problem: info === null ? linuxCaptureProblem() : null,
  };
}

/**
 * Instala o que falta (pacote pulseaudio-utils, ou libpulse no Arch) pedindo a senha na janela do
 * próprio Linux (pkexec). Para o AppImage, que não tem instalação. Devolve { ok, message }.
 */
export async function installLinuxAudioTools() {
  const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { timeout: 3000 }).status === 0;
  const manual = 'sudo apt install pulseaudio-utils (Ubuntu/Debian), sudo dnf install pulseaudio-utils (Fedora) ou sudo pacman -S libpulse (Arch)';
  if (!has('pkexec')) return { ok: false, message: `Não consigo pedir a senha daqui. No Terminal: ${manual}` };
  const plan = has('apt-get')
    ? ['apt-get', ['install', '-y', 'pulseaudio-utils']]
    : has('dnf')
      ? ['dnf', ['install', '-y', 'pulseaudio-utils']]
      : has('zypper')
        ? ['zypper', ['--non-interactive', 'install', 'pulseaudio-utils']]
        : has('pacman')
          ? ['pacman', ['-S', '--noconfirm', '--needed', 'libpulse']]
          : null;
  if (!plan) return { ok: false, message: `Não reconheci o instalador de pacotes deste Linux. No Terminal: ${manual}` };
  const [cmd, args] = plan;
  const result = await new Promise((resolve) => {
    const proc = spawn('pkexec', [cmd, ...args]);
    let err = '';
    proc.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    proc.on('error', (e) => resolve({ code: -1, err: e.message }));
    proc.on('close', (code) => resolve({ code, err }));
  });
  const problem = linuxCaptureProblem();
  if (!problem) return { ok: true, message: 'Pronto: o XMeeting já consegue gravar o som das chamadas.' };
  if (result.code === 126 || result.code === 127) return { ok: false, message: 'A instalação foi cancelada (senha não confirmada).' };
  return { ok: false, message: `A instalação não deu certo (${result.err.trim().split('\n').pop() || `código ${result.code}`}). No Terminal: ${manual}` };
}

/** "pactl list short sinks" → nomes das saídas de som. */
export function parseSinks(text) {
  return String(text)
    .split('\n')
    .map((line) => line.split('\t')[1]?.trim())
    .filter(Boolean)
    .slice(0, MAX_SINKS);
}

function listSinks() {
  return new Promise((resolve) => {
    const proc = spawn(sh.pactl, ['list', 'short', 'sinks']);
    let out = '';
    proc.stdout.on('data', (d) => (out += d));
    proc.on('error', () => resolve(null));
    proc.on('close', (code) => resolve(code === 0 ? parseSinks(out) : null));
  });
}

/** RMS de um pedaço de PCM s16le (0..1). */
function rms(buf) {
  const n = Math.floor(buf.length / 2);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = buf.readInt16LE(i * 2) / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / n);
}

/**
 * Grava os monitores de todas as saídas enquanto a reunião está sendo gravada.
 * onLevel(nível 0..1) é chamado várias vezes por segundo com o maior volume entre as saídas.
 */
export class SinkMonitorCapture {
  constructor(dir, { onLevel = () => {}, onPcm = null, startedAt = null } = {}) {
    this.dir = dir;
    this.fixedStart = startedAt; // começo da gravação (quando a captura liga depois, no meio dela)
    this.onLevel = onLevel;
    this.onPcm = onPcm; // (saída, Buffer s16le 16 kHz): para o detector de voz
    this.active = new Map(); // nome da saída → { parec, ffmpeg, level }
    this.entries = []; // [{ sink, file, offsetMs }]
    this.startedAt = 0;
    this.timer = null;
    this.levelTimer = null;
    this.count = 0;
    this.failures = new Map(); // saída → quantas vezes o parec caiu em menos de 3 s
    this.sinkStats = new Map(); // saída → { peak, activeSec, seconds }: para o teste de áudio
  }

  /** Quanto som cada saída teve: [{ sink, peak, activeSec, seconds }]. */
  stats() {
    return [...this.sinkStats.values()].map((s) => ({ ...s, peak: Number(s.peak.toFixed(4)), activeSec: Number(s.activeSec.toFixed(1)), seconds: Number(s.seconds.toFixed(1)) }));
  }

  async start() {
    this.startedAt = this.fixedStart ?? Date.now();
    await this.sync();
    this.timer = setInterval(() => this.sync().catch(() => {}), POLL_MS);
    this.levelTimer = setInterval(() => {
      let max = 0;
      for (const a of this.active.values()) {
        max = Math.max(max, a.level);
        a.level = 0;
      }
      this.onLevel(max);
    }, 120);
    return this.active.size;
  }

  async sync() {
    if (this.stopped) return;
    const sinks = await listSinks();
    if (!sinks || this.stopped) return;
    for (const [name, a] of this.active) {
      if (!sinks.includes(name) || a.exited) this.close(name); // saída sumiu (ex.: Bluetooth trocou de perfil)
    }
    for (const name of sinks) {
      // Uma saída cujo parec cai logo ao abrir não é reaberta para sempre (cada tentativa vira um arquivo).
      if (!this.active.has(name) && (this.failures.get(name) ?? 0) < 3) this.open(name);
    }
  }

  open(sink) {
    const file = `system-sink-${++this.count}.webm`;
    const offsetMs = Date.now() - this.startedAt;
    // node.dont-reconnect: no PipeWire, quando a saída some (ex.: o fone Bluetooth troca de perfil),
    // a gravação seria levada para a entrada padrão, o MICROFONE. Assim ela só termina.
    const parec = spawn(sh.parec, ['-d', `${sink}.monitor`, '--format=s16le', `--rate=${RATE}`, '--channels=1', '--raw', '--latency-msec=100', '--property=node.dont-reconnect=true']);
    const ffmpeg = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', '32k', '-y', path.join(this.dir, file)]);
    const a = { parec, ffmpeg, level: 0, exited: false };
    const stat = this.sinkStats.get(sink) ?? { sink, peak: 0, activeSec: 0, seconds: 0 };
    this.sinkStats.set(sink, stat);
    const openedAt = Date.now();
    parec.stdout.on('data', (d) => {
      const level = rms(d);
      a.level = Math.max(a.level, level);
      const sec = d.length / 2 / RATE;
      stat.seconds += sec;
      stat.peak = Math.max(stat.peak, level);
      if (level > 0.002) stat.activeSec += sec;
      this.onPcm?.(sink, d);
      if (!ffmpeg.stdin.destroyed) ffmpeg.stdin.write(d);
    });
    parec.on('error', () => (a.exited = true));
    parec.on('close', () => {
      a.exited = true;
      if (!this.stopped && Date.now() - openedAt < 3000) this.failures.set(sink, (this.failures.get(sink) ?? 0) + 1);
      ffmpeg.stdin.end();
    });
    ffmpeg.stdin.on('error', () => {});
    ffmpeg.on('error', () => {});
    a.done = new Promise((resolve) => ffmpeg.on('close', resolve));
    this.active.set(sink, a);
    this.entries.push({ sink, file, offsetMs });
    this.writeManifest();
  }

  close(sink) {
    const a = this.active.get(sink);
    if (!a) return;
    this.active.delete(sink);
    a.parec.kill('SIGTERM'); // o ffmpeg fecha o arquivo quando a entrada termina
  }

  writeManifest() {
    try {
      fs.writeFileSync(path.join(this.dir, MANIFEST), JSON.stringify({ rate: RATE, entries: this.entries }));
    } catch {
      /* sem o manifesto, só perde a captura própria; a do Chromium continua */
    }
  }

  /** Para tudo e espera os arquivos fecharem. */
  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearInterval(this.levelTimer);
    const pending = [...this.active.values()].map((a) => a.done);
    for (const name of [...this.active.keys()]) this.close(name);
    let timer;
    await Promise.race([Promise.all(pending), new Promise((r) => (timer = setTimeout(r, 8000)))]);
    clearTimeout(timer);
  }
}

/**
 * Junta os arquivos de cada saída numa trilha só, cada um no seu lugar do tempo.
 * Devolve o caminho do arquivo misturado, ou null se não houve captura própria.
 */
export async function mixSinkCaptures(dir) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
  } catch {
    return null;
  }
  const entries = (manifest.entries ?? []).filter((e) => {
    try {
      return fs.statSync(path.join(dir, e.file)).size > 200;
    } catch {
      return false;
    }
  });
  if (entries.length === 0) return null;
  const out = path.join(dir, MIXED);
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error'];
  for (const e of entries) args.push('-i', path.join(dir, e.file));
  const delayed = entries.map((e, i) => `[${i}:a]aresample=${RATE},adelay=${Math.max(0, Math.round(e.offsetMs))}:all=1[a${i}]`);
  const mix = entries.length === 1 ? `[a0]anull[out]` : `${entries.map((_, i) => `[a${i}]`).join('')}amix=inputs=${entries.length}:duration=longest:normalize=0[out]`;
  args.push('-filter_complex', [...delayed, mix].join(';'), '-map', '[out]', '-ac', '1', '-c:a', 'libopus', '-b:a', '32k', '-y', out);
  await new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)));
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg falhou ao juntar as saídas de som: ${stderr.trim().slice(-300)}`))));
  });
  return out;
}

/** Apaga os arquivos intermediários (um por saída) depois de misturados. */
function cleanupSinkCaptures(dir) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
    for (const e of manifest.entries ?? []) fs.rmSync(path.join(dir, e.file), { force: true });
  } catch {
    /* nada a limpar */
  }
  fs.rmSync(path.join(dir, MANIFEST), { force: true });
}

const speechIn = async (file) => (fs.existsSync(file) && fs.statSync(file).size > 0 ? speechSeconds(await decodePcm(file)) : 0);

/**
 * Depois da gravação: mistura a captura própria e fica com a trilha do sistema que mais ouviu
 * fala. Se for a própria, ela vira o system.webm (o do Chromium fica como system-chromium.webm).
 * Devolve null se não houve captura própria, ou { source: 'native'|'chromium', nativeSec, chromiumSec }.
 */
export async function adoptBestSystemTrack(dir) {
  const mixed = await mixSinkCaptures(dir);
  if (!mixed) {
    cleanupSinkCaptures(dir);
    return null;
  }
  const chromium = path.join(dir, 'system.webm');
  const nativeSec = await speechIn(mixed);
  const chromiumSec = await speechIn(chromium);
  let source = 'chromium';
  if (nativeSec > chromiumSec) {
    if (fs.existsSync(chromium)) fs.renameSync(chromium, path.join(dir, 'system-chromium.webm'));
    fs.renameSync(mixed, chromium);
    source = 'native';
  } else {
    fs.rmSync(mixed, { force: true });
  }
  cleanupSinkCaptures(dir);
  return { source, nativeSec: Math.round(nativeSec), chromiumSec: Math.round(chromiumSec) };
}
