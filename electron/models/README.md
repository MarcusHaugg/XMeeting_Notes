# Modelos embutidos no app

- `silero_vad.onnx`: Silero VAD (https://github.com/snakers4/silero-vad, licença MIT), na versão
  distribuída pelo sherpa-onnx (`asr-models/silero_vad.onnx`, sha256 9e2449e1...cbb1fd6). Usado ao
  vivo para saber se alguém está falando (voz × ruído de fundo) e parar a gravação de uma reunião
  que acabou. Fica fora do .asar (`asarUnpack`) porque o sherpa-onnx abre o arquivo pelo caminho.
