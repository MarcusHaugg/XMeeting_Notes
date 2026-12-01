// Tudo que envolve ffmpeg: juntar as trilhas no áudio final, preparar as partes enviadas
// para a transcrição, exportar.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';

// Num app empacotado o binário fica fora do .asar
export const FFMPEG = ffmpegStatic.replace('app.asar', 'app.asar.unpacked');

function runFfmpeg(args, { stdout = false, input = null } = {}) {
  return new Promise((resolve, reject) => {
    const base = ['-hide_banner', ...(input ? [] : ['-nostdin']), '-loglevel', 'error'];
    const proc = spawn(FFMPEG, [...base, ...args], { windowsHide: true });
    const chunks = [];
    let stderr = '';
    if (input) {
      proc.stdin.on('error', () => {}); // o ffmpeg pode fechar a entrada antes; o erro real vem pelo código de saída
      proc.stdin.end(input);
    }
    if (stdout) proc.stdout.on('data', (d) => chunks.push(d));
    proc.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-8000);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`ffmpeg falhou (código ${code}): ${stderr.trim().split('\n').slice(-2).join(' ')}`));
    });
  });
}

// aresample=async preenche com silêncio qualquer buraco de tempo na gravação,
// mantendo as duas trilhas alinhadas com o relógio real da reunião.
const ALIGN = 'aresample=async=1:first_pts=0';

// O microfone já passa por controle automático de ganho na captura; o som do sistema (a voz de quem
// está do outro lado) chega cru e às vezes bem mais baixo (visto no Linux). Sem isso, o áudio final
// da reunião deixava a outra pessoa quase inaudível. Só no áudio final: a transcrição lê as trilhas originais.
// Medido com uma fala a -38 dB de pico (60 s): sobe para -9 dB; o chiado de fundo a -75 dB segue inaudível.
export const SYSTEM_LEVELER = 'dynaudnorm=f=150:g=9:p=0.9:m=30';

/** Junta microfone + sistema em um único arquivo audio.m4a (o "áudio inteiro" da reunião). */
export async function finalizeAudio(dir) {
  const inputs = [];
  for (const name of ['mic.webm', 'system.webm']) {
    try {
      if ((await fs.stat(path.join(dir, name))).size > 0) inputs.push({ name, file: path.join(dir, name) });
    } catch {
      /* trilha não gravada */
    }
  }
  if (inputs.length === 0) throw new Error('Nenhum áudio foi gravado.');

  const tmp = path.join(dir, 'audio.tmp.m4a');
  const args = inputs.flatMap((i) => ['-i', i.file]);
  const chain = (i) => (i.name === 'system.webm' ? `${ALIGN},${SYSTEM_LEVELER}` : ALIGN);
  if (inputs.length === 1) {
    args.push('-af', chain(inputs[0]));
  } else {
    args.push(
      '-filter_complex',
      `[0:a]${chain(inputs[0])}[a0];[1:a]${chain(inputs[1])}[a1];[a0][a1]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95[out]`,
      '-map',
      '[out]'
    );
  }
  args.push('-ac', '1', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-y', tmp);
  await runFfmpeg(args);
  await fs.rename(tmp, path.join(dir, 'audio.m4a'));
}

/** Duração em segundos, lida do cabeçalho do arquivo. */
export function probeDuration(file) {
  return new Promise((resolve) => {
    const proc = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-i', file], { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => (stderr += d));
    proc.on('error', () => resolve(0));
    proc.on('close', () => {
      const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      resolve(m ? Math.round(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) : 0);
    });
  });
}

/**
 * Codifica PCM Int16 mono 16 kHz em MP3 32 kbps. O Gemini reduz todo áudio a 16 kbps e
 * mono, então mandar mais qualidade só aumenta o envio: 25 min ficam em ~6 MB.
 */
export function encodeMp3(int16) {
  const input = Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength);
  return runFfmpeg(['-f', 's16le', '-ar', '16000', '-ac', '1', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '32k', '-f', 'mp3', 'pipe:1'], {
    stdout: true,
    input,
  });
}

/** Decodifica uma trilha para PCM Int16 mono 16 kHz, alinhada ao relógio da reunião. */
export async function decodePcm(file) {
  const buf = await runFfmpeg(['-i', file, '-af', ALIGN, '-ac', '1', '-ar', '16000', '-f', 's16le', '-acodec', 'pcm_s16le', 'pipe:1'], {
    stdout: true,
  });
  const bytes = buf.length - (buf.length % 2);
  if (buf.byteOffset % 2 === 0) return new Int16Array(buf.buffer, buf.byteOffset, bytes / 2);
  return new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + bytes));
}

/** Exporta o áudio final: copia o .m4a ou converte para .mp3. */
export async function exportAudioFile(src, dest) {
  if (dest.toLowerCase().endsWith('.mp3')) {
    await runFfmpeg(['-i', src, '-c:a', 'libmp3lame', '-q:a', '4', '-y', dest]);
  } else {
    await fs.copyFile(src, dest);
  }
}
