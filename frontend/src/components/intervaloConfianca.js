/* ==================== INTERVALO DE CONFIANÇA POR HORIZONTE ====================
   Intervalo empírico da previsão do TELEMAC, calculado a partir das rodadas
   passadas (histórico) comparadas com o observado de cada estação.

   Para cada rodada passada e cada horário com observado:
     h = horas desde o início da rodada (horizonte)
     e = previsto − observado (cm)
   Os erros são agrupados em faixas de horizonte; em cada faixa, os percentis
   P10 e P90 de e dão o intervalo de 80 %:
     inferior(h) = previsão(h) − P90(h)
     superior(h) = previsão(h) − P10(h)
   Os limites são forçados a nunca estreitar com o horizonte (quanto mais
   distante do início, menor a confiança) e interpolados entre as faixas. */

export const NIVEL_CONFIANCA = 80; // %
const PERCENTIL_INFERIOR = 0.1;
const PERCENTIL_SUPERIOR = 0.9;

// Faixas de horizonte (h): mais estreitas no início, onde o erro muda mais rápido
const FAIXAS_HORIZONTE = [
  [0, 6],
  [6, 12],
  [12, 24],
  [24, 36],
  [36, 48],
  [48, 72],
  [72, 96],
];

// Pares mínimos numa faixa para que ela entre no cálculo
const MIN_PARES_FAIXA = 8;
// Faixas mínimas com dados para usar o intervalo (senão fica a faixa constante)
const MIN_FAIXAS = 2;
// Tolerância para casar previsto com observado
const TOLERANCIA_MS = 15 * 60 * 1000;

const HORA_MS = 3600 * 1000;

// Percentil com interpolação linear (valores já ordenados)
function percentil(ordenados, p) {
  const pos = (ordenados.length - 1) * p;
  const i = Math.floor(pos);
  const f = pos - i;
  return i + 1 < ordenados.length
    ? ordenados[i] + f * (ordenados[i + 1] - ordenados[i])
    : ordenados[i];
}

// Observado mais próximo (lista ordenada por timestamp), dentro da tolerância
function observadoMaisProximo(observados, ts) {
  let ini = 0;
  let fim = observados.length - 1;
  while (ini < fim) {
    const meio = (ini + fim) >> 1;
    if (observados[meio].ts < ts) ini = meio + 1;
    else fim = meio;
  }
  let melhor = null;
  for (const k of [ini - 1, ini]) {
    const o = observados[k];
    if (o && Math.abs(o.ts - ts) <= TOLERANCIA_MS && (!melhor || Math.abs(o.ts - ts) < Math.abs(melhor.ts - ts))) {
      melhor = o;
    }
  }
  return melhor;
}

/**
 * Tabela do intervalo por horizonte.
 * - rodadas: [[{ ts, valor (cm) }, ...], ...] — uma lista por rodada passada,
 *   ordenada por ts; o primeiro ponto é o início da rodada
 * - observados: [{ ts, valor (cm) }, ...]
 * Retorna [{ h, inferior, superior, n }] (h = centro da faixa; inferior e
 * superior são os percentis do erro, em cm) ou null se não houver dados.
 */
export function calcularIntervaloPorHorizonte(rodadas, observados) {
  const obs = observados
    .filter((o) => Number.isFinite(o.ts) && Number.isFinite(o.valor))
    .sort((a, b) => a.ts - b.ts);
  if (!obs.length) return null;

  const errosPorFaixa = FAIXAS_HORIZONTE.map(() => []);
  for (const rodada of rodadas) {
    if (!rodada.length) continue;
    const inicio = rodada[0].ts;
    for (const p of rodada) {
      if (!Number.isFinite(p.valor)) continue;
      const h = (p.ts - inicio) / HORA_MS;
      const faixa = FAIXAS_HORIZONTE.findIndex(([a, b]) => h >= a && h < b);
      if (faixa < 0) continue;
      const o = observadoMaisProximo(obs, p.ts);
      if (o) errosPorFaixa[faixa].push(p.valor - o.valor);
    }
  }

  const tabela = [];
  let inferior = Infinity;
  let superior = -Infinity;
  FAIXAS_HORIZONTE.forEach(([a, b], i) => {
    const erros = errosPorFaixa[i];
    if (erros.length < MIN_PARES_FAIXA) return;
    erros.sort((x, y) => x - y);
    // Nunca estreita: o limite de cada faixa é pelo menos o da anterior
    inferior = Math.min(inferior, percentil(erros, PERCENTIL_INFERIOR));
    superior = Math.max(superior, percentil(erros, PERCENTIL_SUPERIOR));
    tabela.push({ h: (a + b) / 2, inferior, superior, n: erros.length });
  });

  return tabela.length >= MIN_FAIXAS ? tabela : null;
}

// Percentis do erro no horizonte h: interpola entre as faixas e mantém o
// valor da primeira/última faixa fora delas
export function intervaloNoHorizonte(tabela, h) {
  if (h <= tabela[0].h) return tabela[0];
  const ultima = tabela[tabela.length - 1];
  if (h >= ultima.h) return ultima;
  const k = tabela.findIndex((t) => t.h >= h);
  const [a, b] = [tabela[k - 1], tabela[k]];
  const f = (h - a.h) / (b.h - a.h);
  return {
    inferior: a.inferior + f * (b.inferior - a.inferior),
    superior: a.superior + f * (b.superior - a.superior),
  };
}

export const HORA_EM_MS = HORA_MS;
