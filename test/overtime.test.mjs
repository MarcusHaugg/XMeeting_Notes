import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { ANSWER_MS, ASK_AGAIN_MS, loudByLevel, ongoingEvent, OvertimeWatcher, QUIET_MS, QuietDetector } from '../electron/overtime.js';

const MIN = 60_000;

function watcher(endsInMs) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const log = [];
  const w = new OvertimeWatcher({
    endsAt: endsInMs === null ? null : new Date(Date.now() + endsInMs).toISOString(),
    onAsk: ({ deadline, reason }) => log.push(reason === 'schedule' ? ['pergunta', deadline - Date.now()] : ['pergunta', deadline - Date.now(), reason]),
    onCountdown: (d) => log.push(['contagem', d ? d - Date.now() : null]),
    onStop: (reason) => log.push(reason === 'schedule' ? ['parou'] : ['parou', reason]),
  });
  return { w, log };
}

test('no fim da reunião pergunta; sem resposta em 5 min, para de gravar', (t) => {
  t.after(() => mock.timers.reset());
  const { log } = watcher(30 * MIN);
  mock.timers.tick(30 * MIN - 1);
  assert.deepEqual(log, [], 'antes do fim, nada');
  mock.timers.tick(1);
  assert.deepEqual(log, [['pergunta', ANSWER_MS], ['contagem', ANSWER_MS]]);
  mock.timers.tick(ANSWER_MS - 1);
  assert.equal(log.at(-1)[0], 'contagem', 'ainda esperando a resposta');
  mock.timers.tick(1);
  assert.deepEqual(log.slice(-2), [['contagem', null], ['parou']]);
});

test('"Continuar gravando" pergunta de novo 15 min depois', (t) => {
  t.after(() => mock.timers.reset());
  const { w, log } = watcher(10 * MIN);
  mock.timers.tick(10 * MIN + 2 * MIN); // perguntou e a pessoa respondeu 2 min depois
  w.keepRecording();
  mock.timers.tick(ANSWER_MS * 2);
  assert.ok(!log.some(([e]) => e === 'parou'), 'não para depois de confirmar');
  mock.timers.tick(ASK_AGAIN_MS - ANSWER_MS * 2);
  assert.deepEqual(log.at(-2), ['pergunta', ANSWER_MS], 'pergunta de novo 15 min depois');
  mock.timers.tick(ANSWER_MS);
  assert.deepEqual(log.at(-1), ['parou'], 'e sem resposta de novo, para');
});

test('parar a gravação antes cancela tudo', (t) => {
  t.after(() => mock.timers.reset());
  const { w, log } = watcher(MIN);
  mock.timers.tick(MIN); // perguntou
  w.cancel();
  mock.timers.tick(ASK_AGAIN_MS * 3);
  assert.ok(!log.some(([e]) => e === 'parou'));
});

test('gravação começada depois do fim do compromisso: espera 15 min para perguntar', (t) => {
  t.after(() => mock.timers.reset());
  const { log } = watcher(-10 * MIN);
  mock.timers.tick(ASK_AGAIN_MS - 1);
  assert.deepEqual(log, []);
  mock.timers.tick(1);
  assert.equal(log[0][0], 'pergunta');
});

test('reunião em andamento na agenda (para quem grava sem escolher o compromisso)', () => {
  const now = Date.parse('2026-12-01T15:30:00-03:00');
  const ev = (id, start, end, extra = {}) => ({ id, start: `2026-12-01T${start}:00-03:00`, end: `2026-12-01T${end}:00-03:00`, ...extra });
  const events = [
    ev('manha', '09:00', '10:00'),
    ev('longa', '14:00', '17:00'),
    ev('agora', '15:00', '16:00'),
    ev('dia-todo', '00:00', '23:59', { allDay: true }),
    ev('depois', '17:00', '18:00'),
  ];
  assert.equal(ongoingEvent(events, now).id, 'agora', 'a que começou por último');
  assert.equal(ongoingEvent([ev('ja-vai', '15:33', '16:00')], now).id, 'ja-vai', 'começa em 3 min: conta');
  assert.equal(ongoingEvent([ev('manha', '09:00', '10:00')], now), null);
  assert.equal(ongoingEvent([], now), null);
});

test('silêncio antes do horário: pergunta, e quem continua só é perguntado de novo no fim da agenda', (t) => {
  t.after(() => mock.timers.reset());
  const { w, log } = watcher(60 * MIN);
  mock.timers.tick(20 * MIN);
  w.askNow('quiet');
  assert.deepEqual(log[0], ['pergunta', ANSWER_MS, 'quiet']);
  w.askNow('quiet');
  assert.equal(log.filter(([e]) => e === 'pergunta').length, 1, 'não pergunta duas vezes ao mesmo tempo');
  mock.timers.tick(MIN);
  w.keepRecording();
  mock.timers.tick(40 * MIN - MIN - 1);
  assert.equal(log.filter(([e]) => e === 'pergunta').length, 1);
  mock.timers.tick(1);
  assert.deepEqual(log.at(-2), ['pergunta', ANSWER_MS], 'no fim da agenda pergunta de novo');
});

test('sem agenda: só o silêncio pergunta, e sem resposta para', (t) => {
  t.after(() => mock.timers.reset());
  const { w, log } = watcher(null);
  mock.timers.tick(3 * 3600_000);
  assert.deepEqual(log, [], 'sem compromisso, o horário nunca pergunta');
  w.askNow('quiet');
  mock.timers.tick(ANSWER_MS);
  assert.deepEqual(log.at(-1), ['parou', 'quiet']);
});

test('silêncio: só pergunta depois de ter havido conversa, e uma vez por silêncio', () => {
  let now = 0;
  const q = new QuietDetector({ now: () => now });
  const step = (talking, seconds) => {
    let asked = 0;
    for (let i = 0; i < seconds; i++) {
      now += 1000;
      if (q.update(talking, 1)) asked++;
    }
    return asked;
  };
  const voz = true;
  const chamada = true;
  const silencio = false;

  assert.equal(step(silencio, 10 * 60), 0, 'esperando a reunião começar: não pergunta');
  assert.equal(step(voz, 10) + step(chamada, 30), 0, 'conversa');
  assert.equal(step(silencio, QUIET_MS / 1000 - 1), 0, 'silêncio ainda curto');
  assert.equal(step(silencio, 1), 1, '15 min de silêncio: pergunta');
  assert.equal(step(silencio, 30 * 60), 0, 'não insiste no mesmo silêncio');
  assert.equal(step(voz, 5) + step(silencio, QUIET_MS / 1000), 1, 'voltou a conversa e silenciou de novo: pergunta de novo');
  assert.equal(step(voz, 10 * 60), 0, 'só você falando (apresentando): não pergunta');
  // Sem o detector de voz, vale o volume: o ruído baixo do microfone não conta.
  assert.equal(loudByLevel({ mic: 0.002, system: 0 }), false);
  assert.equal(loudByLevel({ mic: 0.001, system: 0.08 }), true);
});
