// Diagnóstico do áudio gravado: a interface mede o sinal de cada trilha durante a gravação
// (quantos segundos tiveram som de verdade) e aqui isso vira um veredito simples. Existe porque
// a trilha do sistema pode ser aberta com sucesso e só entregar silêncio (visto no Linux), e
// ninguém percebia até tentar transcrever. Sem dependência do Electron.

/** Menos que isso de som, em segundos, numa reunião longa, conta como "trilha muda". */
const SILENT_SECONDS = 3;
/** A gravação precisa ter pelo menos isso para o veredito valer (reuniões curtas podem ser só silêncio). */
const MIN_RECORDING_SECONDS = 45;
/** Para dizer que uma trilha está muda, a outra precisa mostrar que a reunião aconteceu. */
const OTHER_ACTIVE_SECONDS = 20;

const num = (v, max) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(0, Number(v))) : 0);

function cleanTrack(t) {
  if (!t || typeof t !== 'object') return null;
  return { peak: Number(num(t.peak, 1).toFixed(4)), activeSec: Math.round(num(t.activeSec, 24 * 3600)) };
}

/**
 * Normaliza o que a interface mandou (nunca confiar no formato): { seconds, systemSource, mic, system }.
 * Devolve null se não veio nada utilizável.
 */
export function cleanAudioStats(raw, platform = process.platform) {
  if (!raw || typeof raw !== 'object') return null;
  const mic = cleanTrack(raw.mic);
  const system = cleanTrack(raw.system);
  if (!mic && !system) return null;
  const source = ['loopback', 'monitor', 'native', 'none'].includes(raw.systemSource) ? raw.systemSource : 'none';
  return { platform, seconds: Math.round(num(raw.seconds, 24 * 3600)), systemSource: source, mic, system };
}

/**
 * 'system-silent' = o app ouviu você, mas nada das outras pessoas (o caso do Linux);
 * 'mic-silent'    = ouviu as outras pessoas, mas não você;
 * 'all-silent'    = nenhuma das duas trilhas teve som; null = sem problema detectado.
 */
export function audioProblem(stats) {
  if (!stats || stats.seconds < MIN_RECORDING_SECONDS) return null;
  const { mic, system } = stats;
  const micSilent = mic ? mic.activeSec < SILENT_SECONDS : null;
  const systemSilent = system ? system.activeSec < SILENT_SECONDS : null;
  if (micSilent && systemSilent) return 'all-silent';
  if (systemSilent && mic && mic.activeSec >= OTHER_ACTIVE_SECONDS) return 'system-silent';
  if (micSilent && system && system.activeSec >= OTHER_ACTIVE_SECONDS) return 'mic-silent';
  return null;
}
