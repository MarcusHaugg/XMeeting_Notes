// AudioWorklet: entrega o áudio de uma trilha em 16 kHz mono, em blocos de 0,5 s, para o detector
// de voz (o processo principal descobre se alguém está falando ou se é só ruído de fundo).
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000; // quantas amostras de entrada viram uma de saída
    this.acc = 0;
    this.count = 0;
    this.pos = 0;
    this.out = new Float32Array(8000);
    this.n = 0;
  }

  process(inputs) {
    const ch = inputs[0]?.[0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.acc += ch[i];
        this.count++;
        this.pos += 1;
        if (this.pos >= this.step) {
          this.pos -= this.step;
          this.out[this.n++] = this.acc / this.count; // média = filtro simples antes de reduzir a taxa
          this.acc = 0;
          this.count = 0;
          if (this.n === this.out.length) {
            this.port.postMessage(this.out.slice());
            this.n = 0;
          }
        }
      }
    }
    return true;
  }
}

registerProcessor('pcm-tap', PcmTap);
