// Processo separado que escuta a gravação ao vivo e diz quanto de VOZ (não ruído) cada fonte teve.
// Separado para nunca travar a janela nem a gravação; se cair, o app volta a medir pelo volume.
import { LiveVoice } from './voice-activity.js';

const port = process.parentPort;
let voice = null;

port.on('message', ({ data }) => {
  try {
    if (data?.type === 'init') {
      voice = new LiveVoice(data.model);
      port.postMessage({ type: 'ready' });
    } else if (data?.type === 'audio' && voice) {
      const samples = data.samples instanceof Float32Array ? data.samples : Float32Array.from(data.samples ?? []);
      port.postMessage({ type: 'voice', key: data.key, seconds: voice.accept(data.key, samples) });
    }
  } catch (err) {
    port.postMessage({ type: 'error', message: err?.message || String(err) });
  }
});
