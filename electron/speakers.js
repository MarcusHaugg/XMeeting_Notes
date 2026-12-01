// Quem falou: transforma o resultado da separação de vozes (diarização, feita no computador pelo
// sherpa-onnx em local-stt/worker.js) em "Participante 1, 2, 3..." e aplica às falas transcritas.
// Funciona igual para todas as opções de transcrição (no computador, Gemini, OpenAI), e a mesma
// pessoa mantém o número na reunião inteira. Sem dependência do Electron nem do sherpa.

/**
 * Semelhança mínima (cosseno) entre as "impressões de voz" de dois grupos para serem a mesma pessoa.
 * Medido com o modelo CAM++: a mesma pessoa (microfone real, 5 min, com supressão de ruído) ficou
 * entre 0,77 e 0,94; pessoas diferentes, entre 0,31 e 0,73 (0,73 = duas vozes femininas sintéticas).
 */
export const SAME_SPEAKER = 0.75;
/** Grupos com menos que isso de fala (s) são pouco confiáveis e vão para o grupo mais parecido. */
export const MIN_SPEAKER_SECONDS = 3;

const cosine = (a, b) => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

const normalized = (v) => {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return Array.from(v, (x) => x / n);
};

/**
 * A separação "bruta" divide demais (uma pessoa vira vários grupos quando a voz muda de tom).
 * Junta os grupos parecidos: clusters = [{ id, vector, seconds }]. Devolve Map(id → id do grupo final).
 */
export function mergeClusters(clusters, { threshold = SAME_SPEAKER, minSeconds = MIN_SPEAKER_SECONDS } = {}) {
  let groups = clusters
    .filter((c) => c.vector?.length)
    .map((c) => ({ ids: [c.id], seconds: c.seconds, sum: normalized(c.vector).map((x) => x * c.seconds) }));
  const centroid = (g) => g.sum;

  // Junta sempre o par mais parecido, até nenhum par passar do limite.
  for (;;) {
    let best = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const sim = cosine(centroid(groups[i]), centroid(groups[j]));
        if (sim >= threshold && (!best || sim > best.sim)) best = { i, j, sim };
      }
    }
    if (!best) break;
    const [a, b] = [groups[best.i], groups[best.j]];
    a.ids.push(...b.ids);
    a.seconds += b.seconds;
    a.sum = a.sum.map((x, k) => x + b.sum[k]);
    groups.splice(best.j, 1);
  }

  // Grupos minúsculos (uma tosse, um "ok" distorcido) vão para o grupo grande mais parecido.
  const big = groups.filter((g) => g.seconds >= minSeconds);
  if (big.length) {
    for (const g of groups.filter((x) => x.seconds < minSeconds)) {
      const target = big.reduce((best, b) => (cosine(centroid(g), centroid(b)) > cosine(centroid(g), centroid(best)) ? b : best));
      target.ids.push(...g.ids);
    }
    groups = big;
  }

  const map = new Map();
  for (const g of groups) for (const id of g.ids) map.set(id, g.ids[0]);
  for (const c of clusters) if (!map.has(c.id)) map.set(c.id, c.id);
  return map;
}

/**
 * Turnos [{ start, end, speaker }] com os grupos já juntados: numera as pessoas pela ordem em que
 * falam pela primeira vez (0, 1, 2...) e une turnos seguidos da mesma pessoa.
 */
export function finalTurns(turns, merge = new Map()) {
  const order = new Map();
  const out = [];
  for (const t of [...turns].sort((a, b) => a.start - b.start)) {
    const group = merge.get(t.speaker) ?? t.speaker;
    if (!order.has(group)) order.set(group, order.size);
    const speaker = order.get(group);
    const last = out.at(-1);
    if (last && last.speaker === speaker && t.start - last.end < 1.5) last.end = Math.max(last.end, t.end);
    else out.push({ start: t.start, end: t.end, speaker });
  }
  return out;
}

export const speakerCount = (turns) => new Set(turns.map((t) => t.speaker)).size;

/** Quem fala no instante t (s): o turno que contém t, ou o mais próximo até 1,5 s. null se ninguém. */
export function speakerAt(turns, t) {
  let best = null;
  let bestDist = 1.5;
  for (const turn of turns) {
    if (t >= turn.start && t <= turn.end) return turn.speaker;
    const dist = t < turn.start ? turn.start - t : t - turn.end;
    if (dist < bestDist) {
      bestDist = dist;
      best = turn.speaker;
    }
  }
  return best;
}

/** Quem mais fala no intervalo [start, end] (por tempo de sobreposição). */
export function speakerDuring(turns, start, end) {
  const time = new Map();
  for (const t of turns) {
    const o = Math.min(end, t.end) - Math.max(start, t.start);
    if (o > 0) time.set(t.speaker, (time.get(t.speaker) ?? 0) + o);
  }
  if (time.size === 0) return speakerAt(turns, (start + end) / 2);
  return [...time.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/** Instantes (s) em que a pessoa que fala muda: lá a transcrição corta os trechos. */
export function speakerChanges(turns) {
  const cuts = [];
  for (let i = 1; i < turns.length; i++) {
    if (turns[i].speaker !== turns[i - 1].speaker) cuts.push((turns[i - 1].end + turns[i].start) / 2);
  }
  return cuts;
}

export const participantName = (speaker) => `Participante ${speaker + 1}`;
