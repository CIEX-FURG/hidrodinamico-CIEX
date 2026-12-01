/* ==================== CONFIGURAÇÃO DAS CAMADAS ====================
   Fonte única das camadas exibidas no painel de controle, nas legendas
   e no mapa. */

// Camadas base (preenchimento colorido): apenas uma ativa por vez
export const CAMADAS_BASE = [
  {
    id: "nivel",
    rotulo: "Nível",
    legenda: "Nível (cm)",
    gradiente:
      "linear-gradient(to right, #440154, #443983, #31688E, #21908C, #20A387, #35B779, #4EA53B, #B4DE2C, #FDE725, #F8961E, #DC2F02)",
    rotulos: ["-50", "0", "50", "100", "150", "200"]
  },
  {
    id: "corrente",
    rotulo: "Corrente",
    legenda: "Velocidade da corrente (m/s)",
    gradiente:
      "linear-gradient(to right, #2D1E5F, #3B0F70, #2C3E8C, #1F5AA6, #1177B3, #1F9E89, #35B779, #B4DE2C, #FDE725, #F8961E, #DC2F02)",
    rotulos: ["0", "0.3", "0.5", "0.7", "1", "1.3", "1.5", "1.7", "2"]
  },
  {
    id: "vento",
    rotulo: "Vento",
    legenda: "Velocidade do vento (m/s)",
    gradiente:
      "linear-gradient(to right, #440154, #3B0F70, #2C3E8C, #1F5AA6, #1177B3, #1F9E89, #35B779, #B4DE2C, #FDE725, #F8961E, #DC2F02)",
    rotulos: ["0", "5", "10", "15", "20", "25", "30"]
  },
  {
    // Sem campo colorido: exibe apenas os pontos que abrem os gráficos de vazão
    id: "vazao",
    rotulo: "Vazão",
    temporal: false,
    somentePrevisao: true
  }
];

// Camadas base com campo colorido animado pela timeline
export const ehCampoTemporal = (id) =>
  Boolean(id) && CAMADAS_BASE.find((c) => c.id === id)?.temporal !== false;

// Setas de corrente e vento podem aparecer juntas, então têm cores distintas
export const COR_SETA = {
  // Cinza claro: fora das escalas de cores e distinguível do branco do vento
  corrente: "#A3A3A3",
  vento: "#FFFFFF"
};

// Fundo das amostras de seta (painel e escala): cinza-escuro, onde a seta
// cinza-clara da corrente e a branca do vento ficam visíveis
export const FUNDO_AMOSTRA_SETA = "#374151";

// Camadas de vetores (setas de direção): podem se sobrepor
export const CAMADAS_VETORES = [
  { id: "corrente", rotulo: "Corrente" },
  { id: "vento", rotulo: "Vento" }
];

// Cenários disponíveis. Para incluir um novo, basta adicionar uma entrada:
// `prefixo` é o início dos arquivos em /data (ex.: maio_2024_nivel_timestep_000.geojson)
export const CENARIOS = [
  { id: "cenario1", rotulo: "Maio de 2024", prefixo: "maio_2024", dias: 30 }
];

/* ==================== EXPERIMENTAL ====================
   Terceira opção em "Natureza dos dados": previsões de nível por estação
   geradas por modelos experimentais. Cada modelo tem uma pasta em
   /data/previsoes_exp3. Dois formatos são aceitos, nessa ordem:
     /data/previsoes_exp3/<pasta>/previsao_<SENSOR>.csv   (rodada atual, direto)
   ou uma subpasta por rodada (AAAAMMDDhhmm, UTC), com metadados:
     /data/previsoes_exp3/<pasta>/<rodada>/metadados_<rodada>.json
     /data/previsoes_exp3/<pasta>/<rodada>/previsao_<SENSOR>_<rodada>.csv
   (colunas data,horizonte_h,mediana_cm,q10_cm,...,q90_cm; SENSOR como em
   SENSOR_POR_ID de LineChartNivel). O observado vem dos JSONs dos sensores.
   Não há campos no mapa, só os gráficos de nível das estações. */

export const FONTE_EXPERIMENTAL = "experimental";

export const ehExperimental = (fonteDados) => fonteDados === FONTE_EXPERIMENTAL;

export const PASTA_EXPERIMENTAL = "/data/previsoes_exp3";

// Busca da rodada mais recente: o navegador não lista pastas, então testa as
// rodadas de hora em hora, da hora atual para trás, até esse limite
const HORAS_BUSCA_RODADA = 72;
const TESTES_SIMULTANEOS = 6;
// Por quanto tempo reaproveitar a rodada encontrada antes de buscar de novo
const VALIDADE_RODADA_MS = 10 * 60 * 1000;

// Modelos experimentais (um botão por modelo no painel). `pasta` é a
// subpasta de /data/previsoes_exp3 lida pelo botão. Para tirar um modelo do ar
// (ex.: quando não estiver respondendo bem) ou enquanto não houver dados,
// mude `disponivel` para false: ele continua listado no painel, mas não
// pode ser selecionado.
export const MODELOS_EXPERIMENTAIS = [
  { id: "chronos2", rotulo: "Chronos 2", pasta: "chronos2_48h", disponivel: true },
  { id: "tirex2", rotulo: "TiRex 2", pasta: "tirex2_48h", disponivel: true },
  //{ id: "chronos2_zeroshot", rotulo: "Chronos 2 (zero-shot)", disponivel: false },
  { id: "moirai1", rotulo: "Moirai 1", disponivel: false },
  //{ id: "moirai1_zeroshot", rotulo: "Moirai 1 (zero-shot)", disponivel: false },
  { id: "timesfm3", rotulo: "TimesFM 3", disponivel: false }
];

export const buscarModelo = (id) => MODELOS_EXPERIMENTAIS.find((m) => m.id === id);

// Primeiro modelo disponível (seleção inicial)
export const MODELO_EXPERIMENTAL_PADRAO =
  MODELOS_EXPERIMENTAIS.find((m) => m.disponivel)?.id ?? null;

const pastaModelo = (idModelo) => {
  const modelo = buscarModelo(idModelo);
  return modelo?.disponivel && modelo.pasta ? `${PASTA_EXPERIMENTAL}/${modelo.pasta}` : null;
};

// CSV direto na pasta do modelo (sem subpasta de rodada):
// /data/previsoes_exp3/<pasta>/previsao_<SENSOR>.csv
export const caminhoExperimentalDireto = (idModelo, nomeSensor) => {
  const pasta = pastaModelo(idModelo);
  return pasta ? `${pasta}/previsao_${nomeSensor}.csv` : null;
};

// Caminho do CSV de previsão de um modelo/rodada para um sensor (null se o
// modelo estiver indisponível ou sem pasta)
export const caminhoExperimental = (idModelo, rodada, nomeSensor) => {
  const pasta = pastaModelo(idModelo);
  return pasta ? `${pasta}/${rodada}/previsao_${nomeSensor}_${rodada}.csv` : null;
};

const doisDigitos = (n) => String(n).padStart(2, "0");

// Rodadas candidatas (AAAAMMDDhh00, UTC), da hora atual para trás
function rodadasCandidatas() {
  const agora = new Date();
  agora.setUTCMinutes(0, 0, 0);
  return Array.from({ length: HORAS_BUSCA_RODADA + 1 }, (_, i) => {
    const d = new Date(agora.getTime() - i * 3600 * 1000);
    return (
      `${d.getUTCFullYear()}${doisDigitos(d.getUTCMonth() + 1)}${doisDigitos(d.getUTCDate())}` +
      `${doisDigitos(d.getUTCHours())}00`
    );
  });
}

// Metadados da rodada, ou null se ela não existir. O servidor de
// desenvolvimento devolve o index.html (status 200) para arquivo
// inexistente, por isso a resposta precisa ser um JSON válido.
const lerMetadados = (pasta, rodada) =>
  fetch(`${pasta}/${rodada}/metadados_${rodada}.json`)
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);

const cacheRodadas = {};

/**
 * Rodada mais recente de um modelo: { rodada, metadados } ou null se nenhuma
 * for encontrada nas últimas HORAS_BUSCA_RODADA horas. O resultado é
 * reaproveitado por VALIDADE_RODADA_MS (todas as estações usam a mesma busca).
 */
export function buscarUltimaRodada(idModelo) {
  const pasta = pastaModelo(idModelo);
  if (!pasta) return Promise.resolve(null);

  const emCache = cacheRodadas[idModelo];
  if (emCache && Date.now() - emCache.em < VALIDADE_RODADA_MS) return emCache.promessa;

  const promessa = (async () => {
    const candidatas = rodadasCandidatas();
    // Testa em lotes, do mais recente para o mais antigo: para no primeiro lote com rodada
    for (let i = 0; i < candidatas.length; i += TESTES_SIMULTANEOS) {
      const lote = candidatas.slice(i, i + TESTES_SIMULTANEOS);
      const resultados = await Promise.all(lote.map((r) => lerMetadados(pasta, r)));
      const k = resultados.findIndex(Boolean);
      if (k >= 0) return { rodada: lote[k], metadados: resultados[k] };
    }
    return null;
  })();

  cacheRodadas[idModelo] = { em: Date.now(), promessa };
  // Não guarda falha de rede/ausência: a próxima abertura tenta de novo
  promessa.then((r) => {
    if (!r) delete cacheRodadas[idModelo];
  });
  return promessa;
}

// Estações exibidas no mapa no modo experimental (IDs das estações de nível
// com CSV nas pastas dos modelos)
export const ESTACOES_EXPERIMENTAIS = [1, 2, 3, 4, 5, 6];

export const buscarCenario =(fonteDados) => CENARIOS.find((c) => c.id === fonteDados);

export const ehCenario = (fonteDados) => Boolean(buscarCenario(fonteDados));

// Horizonte da timeline: previsão de 72 h ou a duração do cenário
export const horizonteTimeline = (fonteDados) => {
  const cenario = buscarCenario(fonteDados);
  return cenario
    ? { maxTimeStep: cenario.dias * 24, tickInterval: 10 * 24 }
    : { maxTimeStep: 72, tickInterval: 24 };
};
