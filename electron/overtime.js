// A reunião acabou e a gravação continua? O app pergunta "continuar gravando?" e, sem resposta em
// 5 min, para sozinho (a gravação é salva normalmente). Dois motivos para perguntar:
//   - 'schedule': chegou o horário de fim do compromisso da agenda;
//   - 'quiet': ninguém fala há 15 min (nem você, nem a chamada) depois de a reunião ter tido
//     conversa: é o que acontece quando a pessoa sai da chamada antes da hora e esquece de parar.
// Quem escolhe continuar depois do horário é perguntado de novo a cada 15 min.
// Sem dependência do Electron (testável com relógio falso).

export const ANSWER_MS = 5 * 60_000; // tempo para responder antes de parar sozinho
export const ASK_AGAIN_MS = 15 * 60_000; // depois de "Continuar gravando", passado o horário
export const QUIET_MS = 15 * 60_000; // silêncio que conta como "a reunião acabou"
export const QUIET_LEVEL = 0.006; // só sem o detector de voz: volume (RMS 0..1) que conta como som (~ -44 dB)
export const VOICE_SECONDS = 0.2; // com o detector de voz: segundos de fala num segundo que contam como conversa
export const MIN_TALK_SEC = 20; // a reunião precisa ter tido pelo menos isso de conversa

/** Compromisso da agenda acontecendo agora (para gravações começadas sem escolher um). */
export function ongoingEvent(events, now = Date.now()) {
  const candidates = (events ?? []).filter((e) => {
    if (e.allDay || !e.start || !e.end) return false;
    const start = Date.parse(e.start);
    const end = Date.parse(e.end);
    // Começou (ou começa em até 5 min: a pessoa abre a gravação um pouco antes) e ainda não acabou.
    return start - 5 * 60_000 <= now && end > now && end - start <= 12 * 3600_000;
  });
  // Mais de um ao mesmo tempo: o que começou por último é o mais provável.
  return candidates.sort((a, b) => Date.parse(b.start) - Date.parse(a.start))[0] ?? null;
}

/** Sem o detector de voz (ex.: ele não carregou): conta como conversa qualquer trilha com volume. */
export const loudByLevel = (levels) => Object.values(levels ?? {}).some((v) => Number(v) > QUIET_LEVEL);

/**
 * Silêncio durante a gravação: o processo principal chama a cada segundo dizendo se houve conversa
 * (pelo detector de voz, que ignora ruído de fundo). Devolve true quando é hora de perguntar se a
 * reunião acabou (uma vez por silêncio).
 */
export class QuietDetector {
  constructor({ now = () => Date.now(), quietMs = QUIET_MS, minTalkSec = MIN_TALK_SEC } = {}) {
    Object.assign(this, { now, quietMs, minTalkSec });
    this.lastSound = now();
    this.talkSec = 0;
    this.asked = false;
  }

  /** talking: houve conversa nesta medição; dt: segundos desde a última. */
  update(talking, dt) {
    if (talking) {
      this.lastSound = this.now();
      this.talkSec += dt;
      this.asked = false; // voltou a ter conversa: um próximo silêncio pode perguntar de novo
      return false;
    }
    if (this.asked || this.talkSec < this.minTalkSec || this.now() - this.lastSound < this.quietMs) return false;
    this.asked = true;
    return true;
  }
}

/**
 * hooks: onAsk({ deadline, reason }) mostra a pergunta; onCountdown(deadline | null) atualiza a
 * interface; onStop(reason) encerra a gravação. endsAt: fim do compromisso (ou null).
 */
export class OvertimeWatcher {
  constructor({ endsAt = null, onAsk, onCountdown = () => {}, onStop, now = () => Date.now(), timers = globalThis, answerMs = ANSWER_MS, askAgainMs = ASK_AGAIN_MS }) {
    Object.assign(this, { onAsk, onCountdown, onStop, now, timers, answerMs, askAgainMs });
    this.endsAt = endsAt ? Date.parse(endsAt) : NaN;
    this.timer = null;
    this.deadline = null;
    this.reason = null;
    this.done = false;
    if (Number.isFinite(this.endsAt)) {
      // Gravação começada depois do fim do compromisso: espera o intervalo normal antes de perguntar.
      this.schedule(this.endsAt > this.now() ? this.endsAt : this.now() + this.askAgainMs);
    }
  }

  get asking() {
    return this.deadline !== null;
  }

  schedule(at) {
    this.clear();
    this.timer = this.timers.setTimeout(() => this.ask('schedule'), Math.max(0, at - this.now()));
  }

  /** Pergunta agora (ex.: silêncio), se já não estiver perguntando. */
  askNow(reason) {
    if (!this.done && !this.asking) this.ask(reason);
  }

  ask(reason) {
    if (this.done) return;
    this.reason = reason;
    this.deadline = this.now() + this.answerMs;
    this.clear();
    this.timer = this.timers.setTimeout(() => this.expire(), this.answerMs);
    this.onAsk({ deadline: this.deadline, reason });
    this.onCountdown(this.deadline);
  }

  expire() {
    if (this.done) return;
    this.done = true;
    this.deadline = null;
    this.onCountdown(null);
    this.onStop(this.reason);
  }

  /** "Continuar gravando". */
  keepRecording() {
    if (this.done || !this.asking) return;
    this.deadline = null;
    this.clear();
    this.onCountdown(null);
    if (!Number.isFinite(this.endsAt)) return; // sem agenda: só o silêncio pergunta de novo
    // Antes do horário de fim (pergunta pelo silêncio): espera o fim. Depois: de novo em 15 min.
    this.schedule(this.endsAt > this.now() ? this.endsAt : this.now() + this.askAgainMs);
  }

  /** A gravação parou por outro motivo: não pergunta mais nada. */
  cancel() {
    this.done = true;
    this.deadline = null;
    this.clear();
  }

  clear() {
    if (this.timer) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }
}
