// Transcrição e separação de vozes no computador: baixa os modelos na primeira vez e roda o
// worker num processo separado.
import { utilityProcess } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIARIZATION, diarizationPaths, ensureDiarizationModels, ENGINES, ensureModel, modelPaths } from './models.js';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worker.js');

// Deixa núcleos livres para a chamada e para o app: no máximo 4 linhas de execução.
const THREADS = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));

/** Roda uma tarefa no processo separado (prioridade baixa) e devolve o resultado. */
function runWorker(message, { signal, onProgress }) {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(WORKER, [], { serviceName: 'XMeeting Notes - Transcricao', stdio: 'pipe' });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      fn(value);
      child.kill();
    };
    const onAbort = () => finish(reject, new Error('Cancelada.'));
    signal?.addEventListener('abort', onAbort);

    child.stdout?.on('data', (d) => process.stdout.write(d));
    child.stderr?.on('data', (d) => process.stderr.write(d));
    child.on('spawn', () => {
      // Prioridade baixa: a chamada (Teams/Meet/Zoom) e o app continuam fluidos.
      try {
        os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        /* sem permissão para mudar a prioridade: segue normal */
      }
      child.postMessage({ ...message, numThreads: THREADS });
    });
    child.on('message', (msg) => {
      if (msg?.type === 'progress') onProgress?.(msg);
      else if (msg?.type === 'result') finish(resolve, msg.result);
      else if (msg?.type === 'error') finish(reject, new Error(msg.message));
    });
    child.on('exit', (code) => finish(reject, new Error(`O processo de transcrição parou inesperadamente (código ${code}).`)));
  });
}

/**
 * files: [{ track, speaker, path, cuts? }]. engine: 'fast' | 'quality'.
 * cuts (opcional, segundos): onde a pessoa que fala muda; nenhum trecho transcrito atravessa um corte.
 * Devolve [{ track, speaker, segments: [{ start, end, text }] }].
 */
export async function transcribeLocally({ files, engine, language, signal, onProgress }) {
  if (!ENGINES[engine]) throw new Error('Opção de transcrição desconhecida.');
  await ensureModel(engine, {
    signal,
    onProgress: (p) =>
      onProgress?.({ stage: `Baixando o modelo "${ENGINES[engine].label}" (${ENGINES[engine].downloadMb} MB, só na primeira vez)...`, progress: p }),
  });
  if (signal?.aborted) throw new Error('Cancelada.');
  return runWorker({ type: 'run', files, model: modelPaths(engine), language }, { signal, onProgress });
}

/** Separa as vozes de uma trilha: [{ start, end, speaker }] (speaker = 0, 1, 2... pela ordem em que falam). */
export async function diarizeLocally({ path: file, signal, onProgress }) {
  await ensureDiarizationModels({
    signal,
    onProgress: (p) => onProgress?.({ stage: `Baixando o modelo de separação de vozes (${DIARIZATION.downloadMb} MB, só na primeira vez)...`, progress: p }),
  });
  if (signal?.aborted) throw new Error('Cancelada.');
  return runWorker({ type: 'diarize', path: file, models: diarizationPaths() }, { signal, onProgress });
}
