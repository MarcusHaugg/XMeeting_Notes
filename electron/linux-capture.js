// Linux: captura própria do som das outras pessoas, sem depender do Chromium.
//
// O "loopback" do Chromium no Linux só grava a saída de áudio PADRÃO. Com fone Bluetooth/USB (o
// normal em reunião online) a chamada costuma tocar em outra saída, ou a saída muda no meio (o
// Bluetooth troca de perfil quando o microfone do fone liga), e a trilha "Outros" saía muda.
// Aqui gravamos com o parec, conferindo a cada 1,5 s o que entrou e o que saiu:
//   - cada SAÍDA de som (o "monitor": tudo que toca nela). No PulseAudio o monitor vem DEPOIS do
//     volume da saída: com o fone Bluetooth em 20%, a gravação saía ~40 dB mais baixa;
//   - cada PROGRAMA tocando som (Chrome com o Meet, Zoom, Teams...), direto do programa
//     (--monitor-stream): não depende de qual saída nem do volume dela.
// Cada um vira um arquivo Opus; no fim, as duas capturas são misturadas no lugar certo do tempo e o
// app fica com a que mais ouviu fala (por programa, se ela ouviu quase tanto), ou com a do Chromium.
// A trilha escolhida ainda é nivelada se tiver saído fraca.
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
// O pactl responde no idioma do sistema ("Entrada do destino #12" num Linux em português) e a
// leitura espera o inglês ("Sink Input #12"): num Linux em português o app achava que nenhum
// programa tocava som e nunca gravava o navegador direto. Sempre em inglês.
const C_ENV = { ...process.env, LC_ALL: 'C', LANG: 'C', LANGUAGE: '' };

/**
 * O computador tem o que é preciso? Devolve null se sim, ou o motivo em português.
 * "Não encontrado" só quando o programa não existe mesmo; qualquer outro erro vem com a mensagem do
 * sistema (antes, qualquer resposta diferente virava "instale o pulseaudio-utils", mesmo instalado).
 */
export function linuxCaptureProblem() {
  const run = (cmd, args) => spawnSync(cmd, args, { timeout: 8000, encoding: 'utf8', env: C_ENV });
  const detail = (r) => (r.error?.message || r.stderr || r.stdout || '').trim().split('\n').pop() || `código ${r.status}`;
  const parec = run(sh.parec, ['--version']);
  if (parec.error?.code === 'ENOENT') return 'O app não encontrou o "parec". Instale o pacote pulseaudio-utils.';
  const pactl = run(sh.pactl, ['info']);
  if (pactl.error?.code === 'ENOENT') return 'O app não encontrou o "pactl". Instale o pacote pulseaudio-utils.';
  if (pactl.status !== 0 || pactl.error) return `O sistema de som (PulseAudio/PipeWire) não respondeu ao pactl: ${detail(pactl)}`;
  return null;
}

const runText = (cmd, args) =>
  new Promise((resolve) => {
    const proc = spawn(cmd, args, { env: C_ENV });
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
    // "Sink Input #12" (ou, se o idioma escapar, "Entrada do destino #12"): linha sem recuo com #número
    const head = /^\S.*#(\d+)\s*$/.exec(line);
    if (head) {
      cur = { index: Number(head[1]), sink: null, app: null, mute: false, volume: null, pid: null, binary: null };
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
    else if ((m = /^application\.process\.id = "(\d+)"/.exec(t))) cur.pid = Number(m[1]);
    else if ((m = /^application\.process\.binary = "(.*)"/.exec(t))) cur.binary = m[1];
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

async function listSinks() {
  const out = await runText(sh.pactl, ['list', 'short', 'sinks']);
  return out === null ? null : parseSinks(out);
}

/**
 * Os processos deste app: o som deles não entra na gravação. Só os que rodam o MESMO executável
 * (janela, áudio, GPU, detector de voz...). Um programa aberto pelo app (o navegador que abre ao
 * clicar em "Entrar" na reunião, via xdg-open) também é "filho" dele, mas é exatamente a chamada:
 * antes ele entrava como "próprio" e o som da reunião era descartado.
 */
export function ownProcessTree(pairs, root, exeOf) {
  const mine = exeOf(root);
  const own = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid] of pairs) {
      if (own.has(ppid) && !own.has(pid) && mine && exeOf(pid) === mine) {
        own.add(pid);
        grew = true;
      }
    }
  }
  return own;
}

function exeOf(pid) {
  try {
    return fs.readlinkSync(`/proc/${pid}/exe`);
  } catch {
    return null;
  }
}

function ownPids() {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', timeout: 3000 });
  const pairs = String(r.stdout ?? '')
    .split('\n')
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter(([pid, ppid]) => pid && ppid);
  return ownProcessTree(pairs, process.pid, exeOf);
}

/** Programas tocando som agora, menos o próprio XMeeting: [{ index, app }]. */
export function otherStreams(inputs, own) {
  return inputs.filter((i) => !own.has(i.pid) && !/xmeeting/i.test(`${i.app ?? ''} ${i.binary ?? ''}`)).slice(0, MAX_SINKS);
}

async function listStreams() {
  const out = await runText(sh.pactl, ['list', 'sink-inputs']);
  return out === null ? null : otherStreams(parseSinkInputs(out), ownPids());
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
    this.active = new Map(); // "sink:<nome>" ou "stream:<número>" → { parec, ffmpeg, level }
    this.entries = []; // [{ kind: 'sink'|'stream', sink, app?, file, offsetMs }]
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
    this.listen();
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

  sync() {
    // Uma conferência por vez (o aviso do sistema e o relógio podem chegar juntos).
    this.syncing = (this.syncing ?? Promise.resolve()).then(() => this.syncNow()).catch(() => {});
    return this.syncing;
  }

  async syncNow() {
    if (this.stopped) return;
    const [sinks, streams] = await Promise.all([listSinks(), listStreams()]);
    if (this.stopped) return;
    const wanted = new Map();
    for (const name of sinks ?? []) wanted.set(`sink:${name}`, { kind: 'sink', sink: name, args: ['-d', `${name}.monitor`] });
    for (const st of streams ?? []) wanted.set(`stream:${st.index}`, { kind: 'stream', sink: `programa ${st.app ?? st.index}`, app: st.app, args: [`--monitor-stream=${st.index}`] });
    for (const [key, a] of this.active) {
      // saída ou programa que sumiu (ex.: Bluetooth trocou de perfil, chamada encerrada)
      const gone = key.startsWith('sink:') ? sinks && !wanted.has(key) : streams && !wanted.has(key);
      if (gone || a.exited) this.close(key);
    }
    for (const [key, w] of wanted) {
      // Uma fonte cujo parec cai logo ao abrir não é reaberta para sempre (cada tentativa vira um
      // arquivo). Programas ganham mais tentativas: logo depois de aparecer, às vezes ainda não aceitam.
      const limit = w.kind === 'stream' ? 12 : 3;
      if (!this.active.has(key) && (this.failures.get(key) ?? 0) < limit) this.open(key, w);
    }
  }

  /**
   * O sistema de som avisa na hora quando um programa começa a tocar ou uma saída aparece
   * ("pactl subscribe"): assim o começo de uma fala não se perde esperando a próxima conferência
   * (a cada 1,5 s, que continua valendo se o aviso não vier).
   */
  listen() {
    try {
      this.subscriber = spawn(sh.pactl, ['subscribe'], { env: C_ENV });
      let pending = null;
      this.subscriber.stdout.on('data', (d) => {
        if (!/'(new|remove)' on (sink-input|sink) /.test(String(d)) || pending) return;
        // Um instante para o programa ficar pronto: aberta cedo demais, a gravação falha na hora.
        pending = setTimeout(() => {
          pending = null;
          this.sync().catch(() => {});
        }, 400);
      });
      this.subscriber.on('error', () => (this.subscriber = null));
    } catch {
      this.subscriber = null;
    }
  }

  open(key, { kind, sink, app = null, args: source }) {
    const file = `system-${kind}-${++this.count}.webm`;
    const offsetMs = Date.now() - this.startedAt;
    // node.dont-reconnect: no PipeWire, quando a saída some (ex.: o fone Bluetooth troca de perfil),
    // a gravação seria levada para a entrada padrão, o MICROFONE. Assim ela só termina.
    const parec = spawn(sh.parec, [...source, '--format=s16le', `--rate=${RATE}`, '--channels=1', '--raw', '--latency-msec=100', '--property=node.dont-reconnect=true'], { env: C_ENV });
    const ffmpeg = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', '32k', '-y', path.join(this.dir, file)]);
    const a = { parec, ffmpeg, level: 0, exited: false, entry: null };
    const stat = this.sinkStats.get(sink) ?? { sink, peak: 0, activeSec: 0, seconds: 0 };
    this.sinkStats.set(sink, stat);
    const openedAt = Date.now();
    parec.stdout.on('data', (d) => {
      a.entry.seconds = Number((a.entry.seconds + d.length / 2 / RATE).toFixed(2));
      const level = rms(d);
      a.level = Math.max(a.level, level);
      const sec = d.length / 2 / RATE;
      stat.seconds += sec;
      stat.peak = Math.max(stat.peak, level);
      if (level > 0.002) stat.activeSec += sec;
      this.onPcm?.(key, d);
      if (!ffmpeg.stdin.destroyed) ffmpeg.stdin.write(d);
    });
    parec.on('error', () => (a.exited = true));
    parec.on('close', () => {
      a.exited = true;
      if (!this.stopped && Date.now() - openedAt < 3000) this.failures.set(key, (this.failures.get(key) ?? 0) + 1);
      ffmpeg.stdin.end();
    });
    ffmpeg.stdin.on('error', () => {});
    ffmpeg.on('error', () => {});
    a.done = new Promise((resolve) => ffmpeg.on('close', resolve));
    this.active.set(key, a);
    a.entry = { kind, sink, app, file, offsetMs, seconds: 0 };
    this.entries.push(a.entry);
    this.writeManifest();
  }

  close(key) {
    const a = this.active.get(key);
    if (!a) return;
    this.active.delete(key);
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
    this.subscriber?.kill();
    clearInterval(this.timer);
    clearInterval(this.levelTimer);
    const pending = [...this.active.values()].map((a) => a.done);
    for (const name of [...this.active.keys()]) this.close(name);
    let timer;
    await Promise.race([Promise.all(pending), new Promise((r) => (timer = setTimeout(r, 8000)))]);
    clearTimeout(timer);
    this.writeManifest(); // com quantos segundos cada gravação pegou (diagnóstico)
  }
}

/**
 * Junta os arquivos de cada saída numa trilha só, cada um no seu lugar do tempo.
 * Devolve o caminho do arquivo misturado, ou null se não houve captura própria.
 */
export async function mixSinkCaptures(dir, kind = 'sink') {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
  } catch {
    return null;
  }
  const entries = (manifest.entries ?? []).filter((e) => (e.kind ?? 'sink') === kind).filter((e) => {
    try {
      return fs.statSync(path.join(dir, e.file)).size > 200;
    } catch {
      return false;
    }
  });
  if (entries.length === 0) return null;
  const out = path.join(dir, kind === 'sink' ? MIXED : `system-native-${kind}.webm`);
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

// Quanta fala a trilha tem, medida como se já estivesse nivelada: com o fone baixo, a gravação pela
// saída chega 40-60 dB abaixo do normal e, medida crua, contava 0 s de fala; o app ficava com a
// trilha muda do Chromium e jogava fora a que tinha a chamada.
const measure = async (file) => {
  if (!file || !fs.existsSync(file) || fs.statSync(file).size === 0) return { sec: 0, peakDb: -Infinity };
  const pcm = await decodePcm(file);
  const peakDb = speechPeakDb(pcm);
  return { sec: speechSeconds(pcm, 10 ** (levelGainDb(peakDb) / 20)), peakDb };
};

/** Pico "de verdade" da trilha em dB (o 99,9º percentil, para um estalo não contar). */
export function speechPeakDb(pcm) {
  const step = Math.max(1, Math.floor(pcm.length / 400_000)); // amostra até ~400 mil pontos
  const abs = [];
  for (let i = 0; i < pcm.length; i += step) abs.push(Math.abs(pcm[i]));
  if (!abs.length) return -Infinity;
  abs.sort((a, b) => a - b);
  const p = abs[Math.floor(abs.length * 0.999)] / 32768;
  return p > 0 ? 20 * Math.log10(p) : -Infinity;
}

const TARGET_PEAK_DB = -3;
const MAX_BOOST_DB = 50;

/** Quanto subir uma trilha com esse pico (0 se já está boa ou se é silêncio total). */
export function levelGainDb(peakDb) {
  if (!Number.isFinite(peakDb) || peakDb > -12) return 0;
  return Math.min(MAX_BOOST_DB, TARGET_PEAK_DB - peakDb);
}

/** Sobe o volume de uma trilha que saiu fraca (pico abaixo de -12 dB), até +50 dB. Devolve o ganho. */
async function boostIfQuiet(file, peakDb) {
  const gain = levelGainDb(peakDb);
  if (!gain) return 0;
  const tmp = `${file}.nivelado.webm`;
  await new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-af', `volume=${gain.toFixed(1)}dB,alimiter=limit=0.95`, '-c:a', 'libopus', '-b:a', '32k', '-y', tmp], { windowsHide: true });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error('ffmpeg falhou ao nivelar o som dos outros'))));
  });
  fs.renameSync(tmp, file);
  return Math.round(gain);
}

/**
 * Depois da gravação: mistura a captura própria (por saída e por programa) e fica com a trilha do
 * sistema que mais ouviu fala. Por programa ganha se ouviu quase tanto quanto por saída (ela não
 * depende do volume). Se a escolhida for a própria, vira o system.webm (o do Chromium fica como
 * system-chromium.webm) e é nivelada se tiver saído fraca.
 * Devolve null se não houve captura própria, ou
 * { source: 'native'|'chromium', via: 'stream'|'sink'|null, nativeSec, chromiumSec, sinkSec, streamSec, peakDb, boostDb }.
 */
export async function adoptBestSystemTrack(dir) {
  // Para diagnosticar: o que foi gravado, de quem, a partir de que segundo e por quanto tempo.
  let captures = [];
  try {
    captures = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'))
      .entries.filter((e) => (e.seconds ?? 0) > 0.5)
      .map((e) => ({ kind: e.kind ?? 'sink', who: e.app ?? e.sink, fromSec: Math.round(e.offsetMs / 100) / 10, sec: Math.round(e.seconds * 10) / 10 }));
  } catch {
    /* sem manifesto */
  }
  const bySink = await mixSinkCaptures(dir, 'sink');
  const byStream = await mixSinkCaptures(dir, 'stream');
  if (!bySink && !byStream) {
    cleanupSinkCaptures(dir);
    return null;
  }
  const chromium = path.join(dir, 'system.webm');
  const [sink, stream, chrome] = [await measure(bySink), await measure(byStream), await measure(chromium)];
  const useStream = stream.sec > 0 && stream.sec >= sink.sec * 0.8;
  const native = useStream ? { file: byStream, ...stream, via: 'stream' } : { file: bySink, ...sink, via: 'sink' };
  let source = 'chromium';
  let boostDb = 0;
  if (native.file && native.sec > chrome.sec) {
    if (fs.existsSync(chromium)) fs.renameSync(chromium, path.join(dir, 'system-chromium.webm'));
    fs.renameSync(native.file, chromium);
    source = 'native';
    boostDb = await boostIfQuiet(chromium, native.peakDb).catch(() => 0);
  } else if (chrome.sec > 0) {
    boostDb = await boostIfQuiet(chromium, chrome.peakDb).catch(() => 0);
  }
  for (const f of [bySink, byStream]) if (f && f !== native.file) fs.rmSync(f, { force: true });
  if (source !== 'native' && native.file) fs.rmSync(native.file, { force: true });
  cleanupSinkCaptures(dir);
  const r1 = (x) => (Number.isFinite(x) ? Math.round(x) : null);
  return {
    source,
    via: source === 'native' ? native.via : null,
    nativeSec: r1(native.sec),
    chromiumSec: r1(chrome.sec),
    sinkSec: r1(sink.sec),
    streamSec: r1(stream.sec),
    peakDb: r1(source === 'native' ? native.peakDb : chrome.peakDb),
    boostDb,
    captures: captures.slice(0, 20),
  };
}
