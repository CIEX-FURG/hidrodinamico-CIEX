import { useEffect, useMemo, useState, useRef, forwardRef, useImperativeHandle } from "react";
import {
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
  Legend,
  Label,
  ReferenceArea,
} from "recharts";

import * as htmlToImage from "html-to-image";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import {
  MODELOS_EXPERIMENTAIS,
  buscarModelo,
  buscarUltimaRodada,
  caminhoExperimental,
  caminhoExperimentalDireto,
} from "./layers/camadas";
import {
  HORA_EM_MS,
  NIVEL_CONFIANCA,
  calcularIntervaloPorHorizonte,
  intervaloNoHorizonte,
} from "./intervaloConfianca";

// =====================================================================
// CONSTANTES / MAPAS DE CONFIGURAÇÃO DAS ESTAÇÕES
// =====================================================================

// Exibição dos dados HidroSens/UFPel na estação 7 (Pelotas).
// TEMPORARIAMENTE DESATIVADO — mude para true para reativar.
const HIDROSENS_ATIVO = false;
const usaHidrosens = (id) => HIDROSENS_ATIVO && id === 7;

// Nome do sensor (usado para montar os paths dos arquivos JSON) por ID de estação
const SENSOR_POR_ID = {
  1: "FURG_CCMAR",
  2: "S_Lourenco",
  3: "Arambare",
  4: "S_Jose_Norte",
  5: "Itapua",
  6: "Tavares",
  7: "Pelotas",
  8: "Mostardas_DC",
  9: "ColoniaZ3_DC",
  10: "Itapua_DC",
  11: "Viamao_DC",
  12: "Saco_da_Mangueira",
};

// Cota de inundação (cm) por ID de estação
const COTA_INUNDACAO_POR_ID = {
  1: 80, // FURG_CCMAR
  2: 148, // S_Lourenco
  3: 225, // Arambare
  4: 80, // S_Jose_Norte
  5: 280, // Itapuã
};

// Cota de atenção (cm) por ID de estação: início da faixa amarela, que vai
// até a cota de inundação (visão "medidas de dispersão e detalhes")
const COTA_ATENCAO_POR_ID = {
  2: 137, // S_Lourenco
};

// Estações que não devem plotar a linha da cota de inundação no gráfico
const ESTACOES_LINHA_COTA_OCULTA = [2, 3, 5, 6, 7, 8, 9, 10, 11, 12];

const ESTACOES_DEFESA_CIVIL = [8, 9, 10, 11];

// Previsão do histórico (CSV: data,valor_real,valor_corrigido). Usa o valor
// corrigido, equivalente ao campo "valor" da previsão atual.
function lerCsvPrevisao(texto) {
  const [cabecalho, ...linhas] = texto.trim().split(/\r?\n/);
  const colunas = cabecalho.split(",");
  const iData = colunas.indexOf("data");
  const iValor = colunas.indexOf("valor_corrigido");
  return linhas
    .map((linha) => linha.split(","))
    .map((c) => ({ data: c[iData], valor: c[iValor] === "" ? null : Number(c[iValor]) }));
}

// CSV experimental de um modelo/estação
// (data,horizonte_h,mediana_cm,q10_cm,...,q90_cm). Usa a mediana, já em cm,
// e os quantis q10/q90 como intervalo de 80 % (quando existirem).
// Retorna a série prevista e o início da rodada (primeiro horário menos o seu
// horizonte), no formato aceito por formatarAtualizacao.
function lerCsvExperimental(texto) {
  const [cabecalho, ...linhas] = texto.trim().split(/\r?\n/);
  const colunas = cabecalho.split(",");
  const [iData, iHorizonte, iMediana, iQ10, iQ90] = [
    "data",
    "horizonte_h",
    "mediana_cm",
    "q10_cm",
    "q90_cm",
  ].map((n) => colunas.indexOf(n));
  if (iData < 0 || iMediana < 0) return { serie: [], inicioRodada: null };

  const numero = (c, i) => (i >= 0 && c[i] !== undefined && c[i] !== "" ? Number(c[i]) : null);

  const serie = [];
  let primeira = null;
  for (const linha of linhas) {
    const c = linha.split(",");
    if (!c[iData] || c[iMediana] === undefined || c[iMediana] === "") continue;
    const [q10, q90] = [numero(c, iQ10), numero(c, iQ90)];
    serie.push({
      data: c[iData],
      valor: Number(c[iMediana]),
      ...(q10 !== null && q90 !== null ? { inferior: Math.min(q10, q90), superior: Math.max(q10, q90) } : {}),
    });
    const horizonte = iHorizonte >= 0 ? Number(c[iHorizonte]) : NaN;
    if (!isNaN(horizonte) && (!primeira || horizonte < primeira.horizonte)) {
      primeira = { data: c[iData], horizonte };
    }
  }
  return { serie, inicioRodada: primeira ? subtrairHoras(primeira.data, primeira.horizonte) : null };
}

// Texto do CSV, ou null se não existir (o servidor de desenvolvimento
// devolve o index.html com status 200 para arquivo inexistente)
const lerTextoCsv = (caminho) =>
  caminho
    ? fetch(caminho, { cache: "no-cache" })
        .then((res) => (res.ok ? res.text() : null))
        .then((texto) => (texto && !/^\s*</.test(texto) ? texto : null))
        .catch(() => null)
    : Promise.resolve(null);

/**
 * Previsão de um modelo experimental para um sensor:
 * 1º o CSV direto na pasta do modelo; 2º a rodada mais recente em subpasta
 * (com metadados: início da rodada e avisos da estação).
 * Retorna { serie, inicio, aviso } ou null se não houver previsão.
 */
function carregarPrevisaoExperimental(idModelo, nomeSensor) {
  let inicio = null;
  let aviso = null;

  const carregarRodada = () =>
    buscarUltimaRodada(idModelo).then((encontrada) => {
      if (!encontrada) return null;
      const { rodada, metadados } = encontrada;
      // Início da rodada ("2026-11-30T17:00:00Z", UTC como a coluna data)
      inicio = metadados?.origem_utc ?? null;
      aviso =
        Object.values(metadados?.estacoes ?? {}).find((e) => e?.estacao === nomeSensor)?.aviso ??
        null;
      return lerTextoCsv(caminhoExperimental(idModelo, rodada, nomeSensor));
    });

  return lerTextoCsv(caminhoExperimentalDireto(idModelo, nomeSensor))
    .then((texto) => texto ?? carregarRodada())
    .then((texto) => {
      if (!texto) return null;
      const { serie, inicioRodada } = lerCsvExperimental(texto);
      return serie.length ? { serie, inicio: inicio ?? inicioRodada, aviso } : null;
    })
    .catch(() => null);
}

// Normaliza diferentes formatos de data para timestamp (ms); o "Z" é
// descartado, como nas demais datas do gráfico
function obterTimestamp(dateStr) {
  if (!dateStr) return null;
  const padronizada = (dateStr.includes(" ") ? dateStr.replace(" ", "T") : dateStr)
    .replace(/Z$/, "")
    .split(".")[0];
  const d = new Date(padronizada);
  return !isNaN(d.getTime()) ? d.getTime() : null;
}

// Cores das linhas dos modelos experimentais na comparação (visão detalhada),
// na ordem de MODELOS_EXPERIMENTAIS
const CORES_COMPARACAO = ["#0097A7", "#C2185B", "#7CB342", "#6D4C41"];
const chaveComparacao = (id) => `comparacao_${id}`;
// Cor fixa de cada modelo (mesma na aba Experimental e na comparação)
const corModelo = (id) =>
  CORES_COMPARACAO[Math.max(0, MODELOS_EXPERIMENTAIS.findIndex((m) => m.id === id)) % CORES_COMPARACAO.length];
// Cor da previsão do TELEMAC
const COR_TELEMAC = "#2A3D59";

/**
 * Acrescenta às linhas do gráfico as previsões experimentais escolhidas
 * (campo comparacao_<id>). Horários que só existem na série experimental
 * viram novos pontos; neles a linha do observado é interpolada entre os
 * vizinhos (até limiarGapMs) para não ser cortada.
 */
function mesclarComparacao(base, series, limiarGapMs) {
  const ids = Object.keys(series);
  if (!ids.length) return base;

  const porTs = new Map(base.map((item) => [item.timestamp, { ...item }]));
  for (const id of ids) {
    const chave = chaveComparacao(id);
    for (const p of series[id]) {
      const ts = obterTimestamp(p.data);
      if (!ts) continue;
      if (!porTs.has(ts)) porTs.set(ts, { timestamp: ts, dataOriginal: p.data, novo: true });
      porTs.get(ts)[chave] = p.valor;
    }
  }

  const lista = [...porTs.values()].sort((a, b) => a.timestamp - b.timestamp);
  const comObservado = lista.filter((i) => typeof i.observadoLinha === "number");
  return lista.map((item) => {
    if (!item.novo) return item;
    const k = comObservado.findIndex((o) => o.timestamp > item.timestamp);
    const [ant, prox] = [comObservado[k - 1], comObservado[k]];
    let observadoLinha = null;
    if (k > 0 && ant && prox && prox.timestamp - ant.timestamp <= limiarGapMs) {
      const f = (item.timestamp - ant.timestamp) / (prox.timestamp - ant.timestamp);
      observadoLinha = ant.observadoLinha + f * (prox.observadoLinha - ant.observadoLinha);
    }
    const { novo: _novo, ...resto } = item;
    return { ...resto, observadoLinha };
  });
}

// "2026-11-30T17:30:00Z", 0.5 → "2026-11-30T17:00" (mantém o horário do
// arquivo, como nas demais datas do gráfico)
function subtrairHoras(texto, horas) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(texto ?? "");
  if (!m) return null;
  const [, a, mes, d, h, min] = m.map(Number);
  return new Date(Date.UTC(a, mes - 1, d, h, min) - horas * 3600 * 1000).toISOString().slice(0, 16);
}

const MESES = ["jan.", "fev.", "mar.", "abr.", "mai.", "jun.", "jul.", "ago.", "set.", "out.", "nov.", "dez."];

// "2026-10-19T14:15:31.510299Z" → "Previsão atualizada em 19 de out. às 14:15 h"
// (horário como está no arquivo, seguindo o mesmo tratamento das demais datas do gráfico)
function formatarAtualizacao(texto) {
  const m = /^\d{4}-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(texto ?? "");
  if (!m) return null;
  const [, mes, dia, hora, minuto] = m;
  return `Previsão atualizada em ${Number(dia)} de ${MESES[Number(mes) - 1]} às ${hora}:${minuto} h`;
}

// Pastas e arquivos do histórico seguem AAAAMMDDhh; só a rodada das 00h é usada.
// Ex.: /data/historico/2026101600/time_series_Arambare_2026101600.csv
const HORA_HISTORICO = "00";

export const caminhoHistorico = (nomeSensor, dataRef) => {
  const referencia = `${dataRef}${HORA_HISTORICO}`; // dataRef: AAAAMMDD
  return `/data/historico/${referencia}/time_series_${nomeSensor}_${referencia}.csv`;
};

// Rodadas do histórico usadas no intervalo de confiança: hoje e os dias
// anteriores (o pipeline guarda 8 dias — DIAS_RETENCAO_CSV em prev_estacoes)
const DIAS_INTERVALO_CONFIANCA = 8;

// Hoje e os n − 1 dias anteriores, no formato AAAAMMDD
function diasAnteriores(n) {
  const hoje = new Date();
  const dois = (v) => String(v).padStart(2, "0");
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - i);
    return `${d.getFullYear()}${dois(d.getMonth() + 1)}${dois(d.getDate())}`;
  });
}

// Valores exibidos na visão detalhada: 1 casa decimal, vírgula como separador.
// sinal: força "+" nos positivos (ex.: offset)
export const formatarDecimal = (v, sinal = false) =>
  `${sinal && v >= 0 ? "+" : ""}${Number(v).toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}`;

// Cores das áreas de cota (visão detalhada)
const COR_AREA_NORMAL = "#2e7d32";
const COR_AREA_ATENCAO = "#FBC02D";
const COR_AREA_COTA = "#d32f2f";
const OPACIDADE_AREA_COTA = 0.15;

export { SENSOR_POR_ID };

/**
 * Gráfico de nível da estação.
 * - dataHistorico (AAAAMMDD): usa a previsão do histórico em vez da atual
 * - compacto: cabeçalho menor (gráficos secundários)
 * - ocultarCabecalho: o cabeçalho é exibido pelo componente pai (fixo no pop-up);
 *   no PNG baixado ele é desenhado sobre a imagem
 * - onDados: recebe a série unificada (previsão + observado) ao carregar
 * - onAtualizadoEm: recebe a data da última atualização, já formatada
 * - onMetricas: recebe as métricas da estação em correcao_niveis.json
 *   (null se não houver, ou nas previsões do histórico/experimentais)
 * - detalhado: visão de medidas de dispersão — acrescenta o modelo sem
 *   correção do offset, troca a faixa de erro pela de ±RMSE e desenha as
 *   áreas de cota (normal / inundação) no fundo
 */
const ChartNivel = forwardRef(function ChartNivel(
  {
    estacaoSelecionada,
    titulo,
    dataHistorico = null,
    modeloExperimental = null,
    compacto = false,
    ocultarCabecalho = false,
    onDados,
    onAtualizadoEm,
    onMetricas,
    onAviso,
    detalhado = false,
    intervaloConfianca = false,
    onIntervaloDisponivel
  },
  ref
) {
  // ---------------------------------------------------------------------
  // ESTADOS E REFS
  // ---------------------------------------------------------------------
  const chartRef = useRef(null);
  // Linhas vindas da carga (observado, previsão, faixa); `data` (abaixo)
  // acrescenta as previsões experimentais escolhidas para comparação
  const [dadosBase, setData] = useState([]);

  // Visão detalhada: caixas de seleção da legenda
  const [mostrarSemCorrecao, setMostrarSemCorrecao] = useState(true);
  const [mostrarFaixa, setMostrarFaixa] = useState(true);
  // Modelos experimentais marcados para comparação e suas séries:
  // { [id]: { estado: "carregando" | "ok" | "indisponivel", serie } }
  const [comparacao, setComparacao] = useState({});
  const modelosComparacao = detalhado
    ? MODELOS_EXPERIMENTAIS.filter((m) => m.disponivel && m.pasta)
    : [];
  const corComparacao = corModelo;

  const seriesComparacao = Object.fromEntries(
    Object.entries(comparacao)
      .filter(([, c]) => c.estado === "ok")
      .map(([id, c]) => [id, c.serie])
  );
  const chaveSeries = Object.keys(seriesComparacao).sort().join(",");
  const data = useMemo(
    () => mesclarComparacao(dadosBase, seriesComparacao, 2 * 60 * 60 * 1000),
    // seriesComparacao é recriado a cada render; a chave identifica o conteúdo
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dadosBase, chaveSeries]
  );

  // Estação atual: descarta respostas que chegarem depois de trocar de estação
  const estacaoAtualRef = useRef(estacaoSelecionada.id);

  // Marca/desmarca um modelo; a série é carregada a cada vez que é marcado
  const alternarComparacao = (id) => {
    if (comparacao[id]) {
      setComparacao(({ [id]: _removido, ...resto }) => resto);
      return;
    }
    setComparacao((atual) => ({ ...atual, [id]: { estado: "carregando" } }));
    const idEstacao = estacaoSelecionada.id;
    carregarPrevisaoExperimental(id, SENSOR_POR_ID[idEstacao]).then((r) => {
      if (estacaoAtualRef.current !== idEstacao) return;
      setComparacao((agora) =>
        agora[id]?.estado === "carregando"
          ? { ...agora, [id]: r ? { estado: "ok", serie: r.serie } : { estado: "indisponivel" } }
          : agora
      );
    });
  };

  // Outra estação: limpa as comparações
  useEffect(() => {
    estacaoAtualRef.current = estacaoSelecionada.id;
    setComparacao({});
  }, [estacaoSelecionada]);
  const [loading, setLoading] = useState(false);
  const [erroMedio, setErroMedio] = useState(null);
  // Faixa em torno da previsão: "intervalo" (80 %, cresce com o horizonte),
  // "erro" (±erro médio constante) ou null
  const [tipoFaixa, setTipoFaixa] = useState(null);
  const [semPrevisao, setSemPrevisao] = useState(false);
  const [atualizadoEm, setAtualizadoEm] = useState(null);
  const [offset, setOffset] = useState(null);

  const cotaInundacao = COTA_INUNDACAO_POR_ID[estacaoSelecionada.id] ?? null;
  // Só vale se estiver abaixo da cota de inundação
  const cotaAtencao =
    cotaInundacao !== null && COTA_ATENCAO_POR_ID[estacaoSelecionada.id] < cotaInundacao
      ? COTA_ATENCAO_POR_ID[estacaoSelecionada.id]
      : null;
  // Fim da faixa verde: cota de atenção, se houver; senão, a de inundação
  const limiteNormal = cotaAtencao ?? cotaInundacao;
  const ocultarLinhaCota = ESTACOES_LINHA_COTA_OCULTA.includes(estacaoSelecionada.id);
  const isDefesaCivil = ESTACOES_DEFESA_CIVIL.includes(estacaoSelecionada.id);
  // Rótulo e cor da linha "previsao": na aba Experimental é a do modelo
  // (com a do TELEMAC sobreposta); na visão detalhada, identifica o TELEMAC
  const rotuloPrevisao = modeloExperimental
    ? `Previsão - ${buscarModelo(modeloExperimental)?.rotulo ?? modeloExperimental}`
    : detalhado
    ? "Previsão (TELEMAC)"
    : "Previsão";
  const corPrevisao = modeloExperimental ? corModelo(modeloExperimental) : COR_TELEMAC;
  const LIMIAR_GAP_OBSERVADO_MS = 2 * 60 * 60 * 1000; // 2 horas
  // Experimental: observado exibido antes do início da previsão, para
  // comparar a continuidade da série com a rodada
  const JANELA_OBSERVADO_EXPERIMENTAL_MS = 48 * 60 * 60 * 1000;
  // Duração de uma rodada do TELEMAC (LIMITE_STEPS = 96 h no pós-processamento)
  const HORIZONTE_TELEMAC_MS = 96 * 60 * 60 * 1000;

  // ---------------------------------------------------------------------
  // EIXO X (tempo) — domínio baseado no range de datas com previsão
  // ---------------------------------------------------------------------
  const dominioPrevisao = (() => {
    if (!data || data.length === 0) {
      return ["auto", "auto"];
    }

    // Todas as linhas de previsão entram no domínio: a principal, a do
    // TELEMAC sobreposta (aba Experimental) e as de comparação (detalhado).
    // Assim nenhuma fica fora da tela, mesmo que os períodos não coincidam.
    const temValorNum = (v) => v !== null && v !== undefined && !isNaN(v);
    const timestampsPrevisao = data
      .filter(
        (item) =>
          !isNaN(item.timestamp) &&
          (temValorNum(item.previsao) ||
            temValorNum(item.previsaoTelemac) ||
            Object.keys(item).some((k) => k.startsWith("comparacao_") && temValorNum(item[k])))
      )
      .map((item) => item.timestamp);

    if (timestampsPrevisao.length === 0) {
      return ["auto", "auto"];
    }

    // Experimental: começa no observado anterior à rodada (os dados já vêm
    // limitados a JANELA_OBSERVADO_EXPERIMENTAL_MS antes da previsão)
    if (modeloExperimental) {
      return [
        Math.min(data[0].timestamp, ...timestampsPrevisao),
        Math.max(...timestampsPrevisao),
      ];
    }

    return [Math.min(...timestampsPrevisao), Math.max(...timestampsPrevisao)];
  })();

  // Gera ticks fixos às 12h de cada dia dentro do domínio de previsão (desktop)
  const ticks12h = (() => {
    if (!data || data.length === 0) return [];
    if (dominioPrevisao[0] === "auto") return [];

    const [minTs, maxTs] = dominioPrevisao;

    const ticks = [];
    const cursor = new Date(minTs);
    cursor.setHours(12, 0, 0, 0);

    if (cursor.getTime() < minTs) {
      cursor.setDate(cursor.getDate() + 1);
    }

    while (cursor.getTime() <= maxTs) {
      ticks.push(cursor.getTime());
      cursor.setDate(cursor.getDate() + 1);
    }

    // Períodos longos (ex.: previsões de datas distantes sobrepostas): pula
    // dias para não passar de ~10 rótulos e eles não se sobreporem
    const MAX_TICKS = 10;
    const passo = Math.ceil(ticks.length / MAX_TICKS);
    return passo > 1 ? ticks.filter((_, i) => i % passo === 0) : ticks;
  })();

  // Reduz a quantidade de ticks pela metade para telas mobile
  const ticksMobile = ticks12h.filter((_, i) => i % 2 === 0);

  // ---------------------------------------------------------------------
  // EIXO Y (nível em cm) — domínio e ticks fixados em múltiplos de 5
  // ---------------------------------------------------------------------

  // Calcula o domínio (min/max) do eixo Y com margem de 15% e arredondado para múltiplo de 5
  const dominioY = (() => {
    // Com linhas sobrepostas (aba Experimental ou comparação no detalhado),
    // só o que está dentro do eixo X: séries fora da tela não alteram a escala.
    // Sem elas, a escala é calculada como sempre foi.
    const [xMin, xMax] = dominioPrevisao;
    const temSobreposicao = Boolean(modeloExperimental) || Object.keys(seriesComparacao).length > 0;
    const visiveisX =
      temSobreposicao && typeof xMin === "number"
        ? data.filter((item) => item.timestamp >= xMin && item.timestamp <= xMax)
        : data;
    const valores = visiveisX
      .flatMap((item) => [
        item.observado,
        item.observadoHidrosens,
        item.previsao,
        item.previsaoTelemac,
        // O intervalo de confiança entra na escala (se abre bastante no fim do horizonte)
        ...(intervaloConfianca ? [item.previsaoMin, item.previsaoMax] : []),
        // Na visão detalhada a cota vira área de fundo e não entra na escala;
        // entram o que estiver ativo na legenda: modelo sem correção, faixa de
        // ±RMSE e previsões experimentais de comparação
        ...(detalhado
          ? [
              mostrarSemCorrecao ? item.previsaoSemCorrecao : null,
              mostrarFaixa ? item.previsaoMin : null,
              mostrarFaixa ? item.previsaoMax : null,
              ...Object.keys(seriesComparacao).map((id) => item[chaveComparacao(id)]),
            ]
          : [ocultarLinhaCota ? null : item.cotaInundacao]),
      ])
      .filter((v) => v !== null && v !== undefined);

    if (valores.length === 0) return [0, 100];

    const minimo = Math.min(...valores);
    const maximo = Math.max(...valores);
    const margem = (maximo - minimo) * 0.15;

    const min = Math.floor((minimo - margem) / 5) * 5;
    const max = Math.ceil((maximo + margem) / 5) * 5;

    return [min, max];
  })();

  // Escolhe um step múltiplo de 5 (ou maior) mantendo a quantidade de ticks legível
  const ticksY = (() => {
    const [min, max] = dominioY;
    const passos = [5, 10, 15, 20, 25, 50, 100];
    const alvoTicks = 8;

    const step =
      passos.find((p) => (max - min) / p <= alvoTicks) ??
      Math.ceil((max - min) / alvoTicks / 5) * 5;

    const ticks = [];
    for (let v = min; v <= max; v += step) {
      ticks.push(v);
    }
    return ticks;
  })();

  // ---------------------------------------------------------------------
  // RESPONSIVIDADE
  // ---------------------------------------------------------------------
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));

  // ---------------------------------------------------------------------
  // DOWNLOAD DO GRÁFICO COMO IMAGEM (PNG)
  // ---------------------------------------------------------------------
  const baixarGrafico = async () => {
    if (!chartRef.current) return;

    try {
      const PADDING = 12;
      const node = chartRef.current;
      const { width, height } = node.getBoundingClientRect();

      const opcoes = {
        pixelRatio: 3,
        backgroundColor: "#ffffff",
        width: width + PADDING * 2,
        height: height + PADDING * 2,
        style: {
          // como o canvas ficou maior, precisa "deslocar" o conteúdo
          // para dentro da nova área, senão ele fica grudado no canto
          transform: `translate(${PADDING}px, ${PADDING}px)`,
          transformOrigin: "top left",
          width: `${width}px`,
          height: `${height}px`,
        },
      };

      const dataUrl = ocultarCabecalho
        ? await comCabecalho(await htmlToImage.toCanvas(node, opcoes), opcoes.pixelRatio)
        : await htmlToImage.toPng(node, opcoes);

      const link = document.createElement("a");
      link.download = `nivel_${SENSOR_POR_ID[estacaoSelecionada.id]}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      console.error(err);
    }
  };

  // Desenha o cabeçalho (estação, título e atualização) acima do gráfico no PNG
  const comCabecalho = (canvasGrafico, escala) => {
    const alturaCabecalho = 52 * escala;
    const canvas = document.createElement("canvas");
    canvas.width = canvasGrafico.width;
    canvas.height = canvasGrafico.height + alturaCabecalho;

    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const margem = 16 * escala;
    const fonte = getComputedStyle(document.body).fontFamily || "sans-serif";
    ctx.textBaseline = "alphabetic";

    ctx.fillStyle = "#2A3D59";
    ctx.font = `700 ${18 * escala}px ${fonte}`;
    ctx.fillText(estacaoSelecionada.nome, margem, 26 * escala);

    ctx.fillStyle = "#718096";
    ctx.font = `600 ${11 * escala}px ${fonte}`;
    ctx.fillText((titulo ?? "").toUpperCase(), margem, 44 * escala);

    if (atualizadoEm) {
      // Mesmo destaque do pop-up: texto azul em "pílula" de fundo claro
      const texto = atualizadoEm;
      ctx.font = `700 ${12 * escala}px ${fonte}`;
      const largura = ctx.measureText(texto).width + 20 * escala;
      const alturaPilula = 20 * escala;
      const x = canvas.width - margem - largura;
      const y = 12 * escala;

      ctx.fillStyle = "rgba(42, 61, 89, 0.1)";
      ctx.beginPath();
      ctx.roundRect(x, y, largura, alturaPilula, alturaPilula / 2);
      ctx.fill();

      ctx.fillStyle = "#2A3D59";
      ctx.textBaseline = "middle";
      ctx.fillText(texto, x + 10 * escala, y + alturaPilula / 2);
      ctx.textBaseline = "alphabetic";
    }

    ctx.drawImage(canvasGrafico, 0, alturaCabecalho);
    return canvas.toDataURL("image/png");
  };

  // Expõe a função de download para o componente pai via ref
  useImperativeHandle(ref, () => ({
    baixarGrafico,
  }));

  // ---------------------------------------------------------------------
  // CARGA E UNIFICAÇÃO DOS DADOS (observado, previsão, correção, HidroSens)
  // ---------------------------------------------------------------------
  useEffect(() => {
    if (!estacaoSelecionada) return;

    const nomeSensor = SENSOR_POR_ID[estacaoSelecionada.id];
    if (!nomeSensor) return;

    setLoading(true);
    setSemPrevisao(false);

    // Modo experimental: previsão da rodada mais recente do modelo escolhido
    let rodadaExperimental = null;
    let avisoExperimental = null;

    const carregarPrevisao = modeloExperimental
      ? carregarPrevisaoExperimental(modeloExperimental, nomeSensor).then((r) => {
          if (!r) return null;
          rodadaExperimental = r.inicio;
          avisoExperimental = r.aviso;
          return r.serie;
        })
      : dataHistorico
      ? fetch(caminhoHistorico(nomeSensor, dataHistorico))
          .then((res) => {
            if (!res.ok) throw new Error("Previsão do histórico não encontrada");
            return res.text();
          })
          .then(lerCsvPrevisao)
          .catch(() => null)
      : fetch(`/data/time_serie_${nomeSensor}.json`)
          .then((res) => res.json())
          .catch(() => []);

    // Intervalo de confiança por horizonte: só na previsão atual do TELEMAC
    // (as experimentais trazem os próprios quantis; o detalhado usa ±RMSE)
    const usaIntervaloHistorico =
      intervaloConfianca && !modeloExperimental && !dataHistorico && !detalhado;
    const carregarRodadasPassadas = usaIntervaloHistorico
      ? Promise.all(
          diasAnteriores(DIAS_INTERVALO_CONFIANCA).map((dia) =>
            fetch(caminhoHistorico(nomeSensor, dia))
              .then((res) => (res.ok ? res.text() : null))
              // Servidor pode devolver o index.html (SPA) para arquivo inexistente
              .then((texto) => (texto && !/^\s*</.test(texto) ? lerCsvPrevisao(texto) : null))
              .catch(() => null)
          )
        ).then((rodadas) => rodadas.filter(Boolean))
      : Promise.resolve([]);

    Promise.all([
      fetch(`/data/observado_sensor_${nomeSensor}.json`)
        .then((res) => res.json())
        .catch(() => []),
      carregarPrevisao,
      fetch(`/data/correcao_niveis.json`)
        .then((res) => res.json())
        .catch(() => ({})),
      // Somente a estação 7 utiliza o HidroSens/UFPel
      usaHidrosens(estacaoSelecionada.id)
        ? fetch(`/data/observado_sensor_Laranjal_Hidrosens.json`)
            .then((res) => res.json())
            .catch(() => [])
        : Promise.resolve([]),
      carregarRodadasPassadas,
      // Aba Experimental: previsão do TELEMAC sobreposta à do modelo
      modeloExperimental
        ? fetch(`/data/time_serie_${nomeSensor}.json`)
            .then((res) => res.json())
            .catch(() => [])
        : Promise.resolve([]),
    ])
      .then(([jsonObservado, jsonPrevisao, jsonCorrecao, jsonHidrosens, rodadasPassadas, jsonTelemac]) => {
        // Métricas de validação: só valem para a previsão atual do TELEMAC
        const metricas =
          dataHistorico || modeloExperimental ? null : jsonCorrecao[nomeSensor] ?? null;
        onMetricas?.(metricas);
        // Aviso da estação nos metadados da rodada experimental (ex.: sensor travado)
        onAviso?.(avisoExperimental);

        if (jsonPrevisao === null) {
          if (intervaloConfianca) onIntervaloDisponivel?.(false);
          setSemPrevisao(true);
          setData([]);
          onDados?.([]);
          setLoading(false);
          return;
        }

        const mapaAgrupado = {};

        // --- Data da última atualização (não se aplica às previsões do histórico) ---
        // No modo experimental, usa o início da rodada do modelo
        const atualizacao = modeloExperimental
          ? formatarAtualizacao(rodadaExperimental)
          : dataHistorico
          ? null
          : formatarAtualizacao(jsonCorrecao.gerado_em);
        setAtualizadoEm(atualizacao);
        onAtualizadoEm?.(atualizacao);

        // --- Erro médio de correção (usado na faixa de erro e no tooltip) ---
        // Não é exibido nas previsões do histórico nem nas experimentais.
        // Na visão detalhada a faixa é de ±RMSE.
        const erro = detalhado ? metricas?.rmse_cm : metricas?.mae_corrigido_cm;

        // Offset do modelo (visão detalhada): desloca a série corrigida
        const offsetModelo =
          detalhado && typeof metricas?.offset_cm === "number" ? metricas.offset_cm : null;
        setOffset(offsetModelo);

        if (erro !== undefined && erro !== null) {
          setErroMedio(Number(erro.toFixed(2)));
        } else {
          setErroMedio(null);
        }

        // --- Insere os pontos observados (CIEX) no mapa agrupado por timestamp ---
        jsonObservado.forEach((item) => {
          const ts = obterTimestamp(item.data);
          if (!ts) return;

          mapaAgrupado[ts] = {
            timestamp: ts,
            dataOriginal: item.data,
            observado: item.valor,
            observadoHidrosens: null,
            previsao: null,
          };
        });

        // --- Insere os pontos observados via HidroSens/UFPel (exclusivo estação 7) ---
        if (usaHidrosens(estacaoSelecionada.id)) {
          jsonHidrosens.forEach((item) => {
            const ts = obterTimestamp(item.data);
            if (!ts) return;

            const valor =
              item.valor !== null && item.valor !== undefined
                ? Number(item.valor)
                : null;

            if (mapaAgrupado[ts]) {
              mapaAgrupado[ts].observadoHidrosens = valor;
            } else {
              mapaAgrupado[ts] = {
                timestamp: ts,
                dataOriginal: item.data,
                observado: null,
                observadoHidrosens: valor,
                previsao: null,
              };
            }
          });
        }

        // --- Insere os pontos de previsão (convertendo metros para centímetros;
        //     a previsão experimental já vem em cm) ---
        const fatorCm = modeloExperimental ? 1 : 100;
        jsonPrevisao.forEach((item) => {
          const ts = obterTimestamp(item.data);
          if (!ts) return;

          const valorEmCentimetros =
            item.valor !== null && item.valor !== undefined
              ? Number((item.valor * fatorCm).toFixed(1))
              : null;

          // Quantis do modelo experimental (intervalo de 80 %), já em cm
          const quantis =
            item.inferior !== undefined
              ? { previsaoInferior: item.inferior, previsaoSuperior: item.superior }
              : {};

          if (mapaAgrupado[ts]) {
            Object.assign(mapaAgrupado[ts], { previsao: valorEmCentimetros, ...quantis });
          } else {
            mapaAgrupado[ts] = {
              timestamp: ts,
              dataOriginal: item.data,
              observado: null,
              previsao: valorEmCentimetros,
              ...quantis,
            };
          }
        });

        // --- Aba Experimental: previsão do TELEMAC (metros → cm) como linha
        //     sobreposta (previsaoTelemac); a do modelo continua em "previsao" ---
        (Array.isArray(jsonTelemac) ? jsonTelemac : []).forEach((item) => {
          const ts = obterTimestamp(item.data);
          if (!ts || item.valor === null || item.valor === undefined) return;
          const valor = Number((item.valor * 100).toFixed(1));
          if (mapaAgrupado[ts]) {
            mapaAgrupado[ts].previsaoTelemac = valor;
          } else {
            mapaAgrupado[ts] = {
              timestamp: ts,
              dataOriginal: item.data,
              observado: null,
              previsao: null,
              previsaoTelemac: valor,
            };
          }
        });

        // --- Intervalo de confiança do TELEMAC: erros das rodadas passadas por
        //     horizonte (ver intervaloConfianca.js) ---
        const rodadasEmCm = rodadasPassadas
          .map((rodada) =>
            rodada
              .map((p) => ({ ts: obterTimestamp(p.data), valor: p.valor === null ? NaN : p.valor * 100 }))
              .filter((p) => p.ts)
              .sort((a, b) => a.ts - b.ts)
          )
          .filter((rodada) => rodada.length);
        const tabelaIntervalo = usaIntervaloHistorico
          ? calcularIntervaloPorHorizonte(
              rodadasEmCm,
              jsonObservado.map((o) => ({ ts: obterTimestamp(o.data), valor: Number(o.valor) }))
            )
          : null;

        // Experimental: descarta o observado anterior à janela antes da previsão
        // (também não entra na escala do eixo Y)
        const tsPrevisao = Object.values(mapaAgrupado)
          .filter((i) => i.previsao !== null && i.previsao !== undefined)
          .map((i) => i.timestamp);
        // A previsão do TELEMAC sobreposta nunca é cortada: a janela começa,
        // no máximo, no início da rodada atual dele (fim da série − 96 h)
        const tsTelemac = Object.values(mapaAgrupado)
          .filter((i) => i.previsaoTelemac !== null && i.previsaoTelemac !== undefined)
          .map((i) => i.timestamp);
        const inicioRodadaTelemac = tsTelemac.length
          ? Math.max(...tsTelemac) - HORIZONTE_TELEMAC_MS
          : Infinity;
        const inicioJanela =
          modeloExperimental && tsPrevisao.length
            ? Math.min(Math.min(...tsPrevisao) - JANELA_OBSERVADO_EXPERIMENTAL_MS, inicioRodadaTelemac)
            : -Infinity;

        // Faixa em torno da previsão:
        // - gráfico do intervalo de confiança: intervalo de 80 % (quantis do
        //   experimental ou empírico do TELEMAC); sem ele, nenhuma faixa
        // - demais gráficos: ±erro médio (±RMSE no detalhado), como antes
        const temQuantis =
          intervaloConfianca &&
          Object.values(mapaAgrupado).some((i) => i.previsaoInferior !== undefined);
        // Início da rodada atual. O time_serie do TELEMAC guarda também as
        // previsões anteriores ao início da rodada, então o primeiro ponto não
        // serve: usa a rodada do histórico que termina junto com a previsão
        // atual; sem ela, o fim da previsão menos a duração de uma rodada.
        const inicioPrevisao = (() => {
          if (!tsPrevisao.length) return null;
          const fim = Math.max(...tsPrevisao);
          const atual = rodadasEmCm.find(
            (r) => Math.abs(r[r.length - 1].ts - fim) <= HORA_EM_MS
          );
          if (atual) return atual[0].ts;
          const duracao = Math.max(0, ...rodadasEmCm.map((r) => r[r.length - 1].ts - r[0].ts));
          return duracao ? fim - duracao : Math.min(...tsPrevisao);
        })();
        if (intervaloConfianca) onIntervaloDisponivel?.(Boolean(temQuantis || tabelaIntervalo));
        setTipoFaixa(
          intervaloConfianca
            ? temQuantis || tabelaIntervalo
              ? "intervalo"
              : null
            : erro !== undefined && erro !== null
            ? "erro"
            : null
        );

        // --- Monta a lista final ordenada, calculando a faixa (min/max) ---
        const listaUnificada = Object.values(mapaAgrupado)
          .filter((item) => item.timestamp >= inicioJanela)
          .sort((a, b) => a.timestamp - b.timestamp)
          .map((item) => {
            const temPrevisao = item.previsao !== null && item.previsao !== undefined;
            const temErro = erro !== undefined && erro !== null;

            let previsaoMin = null;
            let previsaoMax = null;
            if (intervaloConfianca) {
              if (temPrevisao && temQuantis && item.previsaoInferior !== undefined) {
                previsaoMin = item.previsaoInferior;
                previsaoMax = item.previsaoSuperior;
              } else if (temPrevisao && tabelaIntervalo && item.timestamp >= inicioPrevisao) {
                // observado = previsto − erro → [previsto − P90, previsto − P10]
                // (só a partir do início da rodada atual)
                const h = (item.timestamp - inicioPrevisao) / HORA_EM_MS;
                const { inferior, superior } = intervaloNoHorizonte(tabelaIntervalo, h);
                previsaoMin = Number((item.previsao - superior).toFixed(1));
                previsaoMax = Number((item.previsao - inferior).toFixed(1));
              }
            } else if (temPrevisao && temErro) {
              previsaoMin = Number((item.previsao - erro).toFixed(1));
              previsaoMax = Number((item.previsao + erro).toFixed(1));
            }

            return {
              ...item,
              previsaoSemCorrecao:
                temPrevisao && offsetModelo !== null
                  ? Number((item.previsao + offsetModelo).toFixed(1))
                  : null,
              previsaoMin,
              previsaoMax,
              faixaErro:
                previsaoMin !== null && previsaoMax !== null
                  ? [previsaoMin, previsaoMax]
                  : null,
              cotaInundacao,
            };
          });

        // -----------------------------------------------------------------
        // SÉRIE PARA A LINHA OBSERVADA (observadoLinha)
        // - ponto observado: usa o próprio valor
        // - timestamp sem observado entre dois observados a <= 2h: interpola
        //   (evita que a linha seja cortada por timestamps só de previsão)
        // - gap real (> 2h) ou fora do range observado: null (linha quebra)
        // -----------------------------------------------------------------
        const obs = listaUnificada.filter(
          (i) => i.observado !== null && i.observado !== undefined
        );

        const listaComLinha = listaUnificada.map((item) => {
          if (item.observado !== null && item.observado !== undefined) {
            return { ...item, observadoLinha: item.observado };
          }

          // acha vizinhos observados (anterior e próximo)
          let ant = null;
          let prox = null;
          for (let k = 0; k < obs.length; k++) {
            if (obs[k].timestamp < item.timestamp) ant = obs[k];
            else {
              prox = obs[k];
              break;
            }
          }

          if (ant && prox && prox.timestamp - ant.timestamp <= LIMIAR_GAP_OBSERVADO_MS) {
            const f = (item.timestamp - ant.timestamp) / (prox.timestamp - ant.timestamp);
            return {
              ...item,
              observadoLinha: ant.observado + f * (prox.observado - ant.observado),
            };
          }

          return { ...item, observadoLinha: null }; // gap real: a linha quebra
        });

        setData(listaComLinha);
        onDados?.(listaComLinha);
        setLoading(false);
      })
      .catch((error) => {
        console.error("Erro geral na unificação das séries:", error);
        if (intervaloConfianca) onIntervaloDisponivel?.(false);
        setLoading(false);
      });
  }, [
    estacaoSelecionada,
    dataHistorico,
    modeloExperimental,
    detalhado,
    intervaloConfianca,
    onIntervaloDisponivel,
    onDados,
    onAtualizadoEm,
    onMetricas,
    onAviso,
  ]);

  // ---------------------------------------------------------------------
  // RENDER — estado de carregamento
  // ---------------------------------------------------------------------
  if (loading) {
    return (
      <div
        style={{
          display: "flex",
          height: "100%",
          alignItems: "center",
          justifyContent: "center",
          color: "#2A3D59",
          fontSize: "12px",
          fontWeight: "600",
        }}
      >
        Sincronizando séries temporais...
      </div>
    );
  }

  if (semPrevisao) {
    return (
      <div
        style={{
          display: "flex",
          height: "100%",
          alignItems: "center",
          justifyContent: "center",
          color: "#718096",
          fontSize: "12px",
          fontWeight: "600",
        }}
      >
        {modeloExperimental
          ? "Previsão experimental não encontrada para esta estação."
          : "Previsão não encontrada para esta data."}
      </div>
    );
  }

  // Gráfico do intervalo sem dados para calculá-lo: não exibe nada (o pai
  // esconde a seção via onIntervaloDisponivel)
  if (intervaloConfianca && tipoFaixa !== "intervalo") return null;

  // ---------------------------------------------------------------------
  // RENDER — gráfico principal
  // ---------------------------------------------------------------------
  return (
    <div style={{ width: "100%", height: "100%", minHeight: "200px", position: "relative" }}>
      <div
        ref={chartRef}
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Cabeçalho: nome da estação e título do gráfico */}
        {!ocultarCabecalho && (
        <div style={{ display: "flex", flexDirection: "column", padding: "4px 4px 0 4px" }}>
          <span style={{ fontSize: compacto ? "14px" : "18px", fontWeight: "700", color: "#2A3D59" }}>
            {estacaoSelecionada.nome}
          </span>
          <span
            style={{
              fontSize: "11px",
              textTransform: "uppercase",
              letterSpacing: "0.5px",
              color: "#718096",
              fontWeight: "600",
            }}
          >
            {titulo}
          </span>
          {atualizadoEm && (
            <span style={{ fontSize: "11px", color: "#718096", fontWeight: "500", marginTop: "1px" }}>
              {atualizadoEm}
            </span>
          )}
        </div>
        )}

        {/* Ocupa só o espaço abaixo do cabeçalho (o eixo X não é cortado) */}
        <div style={{ flex: 1, minHeight: 0 }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 10, right: 30, left: 5, bottom: 20 }}>
            <CartesianGrid strokeDasharray="3 3" />

            {/* Eixo X: timestamps com ticks fixos às 12h, formatados em pt-BR */}
            <XAxis
              dataKey="timestamp"
              type="number"
              domain={dominioPrevisao}
              allowDataOverflow={true}
              interval={0}
              tickCount={isMobile ? 6 : 12}
              ticks={isMobile ? ticksMobile : ticks12h}
              tick={({ x, y, payload }) => {
                const d = new Date(payload.value);
                if (isNaN(d.getTime())) return null;

                const data = d.toLocaleDateString("pt-BR", {
                  day: "2-digit",
                  month: "2-digit",
                });
                const hora = d.toLocaleTimeString("pt-BR", {
                  hour: "2-digit",
                  minute: "2-digit",
                });

                return (
                  <g transform={`translate(${x},${y + 7})`}>
                    <text textAnchor="middle" fill="#666" fontSize="14px">
                      <tspan x="0" dy="10">
                        {data}
                      </tspan>
                      <tspan x="0" dy="14" fontSize="12px" fill="#888">
                        {hora}
                      </tspan>
                    </text>
                  </g>
                );
              }}
            />

            {/* Eixo Y: nível em cm, com domínio e ticks fixados em múltiplos de 5 */}
            <YAxis
              domain={dominioY}
              ticks={ticksY}
              allowDecimals={false}
              allowDataOverflow={true}
              tick={({ x, y, payload }) => (
                <text x={x - 5} y={y + 4} textAnchor="end" fontSize="14px" fill="#5f5f5f">
                  {payload.value}
                </text>
              )}
            >
              <Label
                value="Nível (cm)"
                angle={-90}
                position="insideLeft"
                style={{
                  textAnchor: "middle",
                  fill: "#5f5f5fff",
                  fontWeight: "600",
                  fontSize: "14px",
                }}
              />
            </YAxis>

            {/* Tooltip customizado: exibe valores das séries visíveis + cota + erro médio */}
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload || payload.length === 0) return null;

                const d = new Date(label);
                const dataFormatada = isNaN(d.getTime())
                  ? label
                  : d.toLocaleString("pt-BR", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    });

                const visiveis = payload.filter(
                  ({ dataKey, value }) =>
                    !["previsaoMin", "previsaoMax", "faixaErro", "cotaInundacao"].includes(
                      dataKey
                    ) &&
                    // Linhas sobrepostas (comparações e TELEMAC na aba Experimental):
                    // só nos horários em que têm valor
                    !(
                      (String(dataKey).startsWith("comparacao_") || dataKey === "previsaoTelemac") &&
                      (value === null || value === undefined)
                    )
                );

                return (
                  <div
                    style={{
                      background: "#fff",
                      border: "1px solid #ccc",
                      borderRadius: 4,
                      padding: "8px 12px",
                      fontSize: 13,
                    }}
                  >
                    <p style={{ margin: 0, fontWeight: 600 }}>{`Data: ${dataFormatada}`}</p>

                    {visiveis.map((p) => {
                      // Para a linha observada, mostra o valor medido (não o interpolado)
                      const valor =
                        p.dataKey === "observadoLinha" ? p.payload.observado : p.value;

                      return (
                        <p key={p.dataKey} style={{ margin: 0, color: p.color }}>
                          {`${p.name}: ${
                            valor !== null && valor !== undefined
                              ? `${detalhado ? formatarDecimal(valor) : valor} cm`
                              : "Ausente"
                          }`}
                        </p>
                      );
                    })}

                    {cotaInundacao !== null && (
                      <p style={{ margin: 0, color: "#2e7d32", fontWeight: 400 }}>
                        {`Cota de Inundação: ${cotaInundacao} cm`}
                      </p>
                    )}

                    {tipoFaixa === "intervalo" && payload[0]?.payload?.previsaoMin != null ? (
                      <p style={{ margin: 0, color: "#666" }}>
                        {`Intervalo de ${NIVEL_CONFIANCA} %: ${formatarDecimal(
                          payload[0].payload.previsaoMin
                        )} a ${formatarDecimal(payload[0].payload.previsaoMax)} cm`}
                      </p>
                    ) : (
                      tipoFaixa === "erro" &&
                      erroMedio !== null &&
                      (!detalhado || mostrarFaixa) && (
                        <p style={{ margin: 0, color: "#999" }}>
                          {detalhado
                            ? `± ${formatarDecimal(erroMedio)} cm (RMSE)`
                            : `± ${erroMedio} cm de margem de erro`}
                        </p>
                      )
                    )}
                  </div>
                );
              }}
            />

            {/* Legenda própria: só mostra a cota se a estação tiver valor cadastrado */}
            <Legend
              verticalAlign="top"
              content={() => {
                const itens = [
                  ...(modeloExperimental
                    ? [{ label: "Previsão (TELEMAC)", color: COR_TELEMAC, shape: "circle" }]
                    : []),
                  { label: rotuloPrevisao, color: corPrevisao, shape: "circle" },
                  {
                    label: isDefesaCivil ? "Observado - DC" : "Observado - CIEX",
                    color: isDefesaCivil ? "#F9A825" : "#ff7300",
                    shape: "circle",
                  },
                  ...(usaHidrosens(estacaoSelecionada.id)
                    ? [{ label: "Observado - HidroSens UFPel", color: "#7B1FA2", shape: "circle" }]
                    : []),
                  ...(detalhado && offset !== null
                    ? [
                        {
                          label: `Modelo sem correção (offset: ${formatarDecimal(offset, true)} cm)`,
                          color: "#2A3D59",
                          shape: "dash",
                          // Caixa de seleção para mostrar/ocultar
                          marcado: mostrarSemCorrecao,
                          onAlternar: () => setMostrarSemCorrecao((v) => !v),
                        },
                      ]
                    : []),
                  ...(tipoFaixa === "intervalo"
                    ? [{ label: `Intervalo de confiança (${NIVEL_CONFIANCA} %)`, color: "#2A3D59", shape: "area" }]
                    : tipoFaixa === "erro" && erroMedio !== null
                    ? [
                        {
                          label: detalhado
                            ? `Faixa de erro (RMSE: ±${formatarDecimal(erroMedio)} cm)`
                            : "Erro médio",
                          color: "#808080",
                          shape: "rect",
                          ...(detalhado
                            ? { marcado: mostrarFaixa, onAlternar: () => setMostrarFaixa((v) => !v) }
                            : {}),
                        },
                      ]
                    : []),
                  ...(detalhado && cotaInundacao !== null
                    ? [
                        { label: `Normal (até ${limiteNormal} cm)`, color: COR_AREA_NORMAL, shape: "area" },
                        ...(cotaAtencao !== null
                          ? [{ label: `Cota de atenção (${cotaAtencao} cm)`, color: COR_AREA_ATENCAO, shape: "area" }]
                          : []),
                        { label: `Cota de inundação (${cotaInundacao} cm)`, color: COR_AREA_COTA, shape: "area" },
                      ]
                    : []),
                  ...(!detalhado && cotaInundacao !== null
                    ? [
                        {
                          label: `Cota de inundação (${cotaInundacao} cm)`,
                          color: "#2e7d32",
                          shape: "circle",
                        },
                      ]
                    : []),
                ];

                // Visão detalhada: modelos experimentais para comparar com o TELEMAC
                const itensComparacao = modelosComparacao.map((m) => {
                  const estado = comparacao[m.id]?.estado;
                  return {
                    label: `${m.rotulo}${
                      estado === "carregando"
                        ? " (carregando…)"
                        : estado === "indisponivel"
                        ? " (sem previsão)"
                        : ""
                    }`,
                    color: corComparacao(m.id),
                    shape: "line",
                    marcado: Boolean(comparacao[m.id]),
                    onAlternar: () => alternarComparacao(m.id),
                  };
                });

                const estiloLista = {
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "16px",
                  listStyle: "none",
                  margin: 0,
                  fontSize: "13px",
                  fontWeight: 600,
                };

                const amostra = (item) =>
                  item.shape === "dash" || item.shape === "line" ? (
                    <span
                      style={{
                        width: 16,
                        borderTop: `2.5px ${item.shape === "dash" ? "dashed" : "solid"} ${item.color}`,
                        display: "inline-block",
                      }}
                    />
                  ) : (
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        background: item.color,
                        // áreas de cota: mesma transparência do gráfico, com contorno
                        opacity: item.shape === "area" ? 0.35 : 1,
                        outline: item.shape === "area" ? `1px solid ${item.color}` : "none",
                        borderRadius: item.shape === "circle" ? "50%" : 2,
                        display: "inline-block",
                      }}
                    />
                  );

                // Item com caixa de seleção: o rótulo inteiro é clicável
                const itemLegenda = (item) => (
                  <li
                    key={item.label}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      color: item.color,
                      opacity: item.onAlternar && !item.marcado ? 0.6 : 1,
                    }}
                  >
                    {item.onAlternar ? (
                      <label style={{ display: "flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={item.marcado}
                          onChange={item.onAlternar}
                          style={{ margin: 0, accentColor: item.color, cursor: "pointer" }}
                        />
                        {amostra(item)}
                        {item.label}
                      </label>
                    ) : (
                      <>
                        {amostra(item)}
                        {item.label}
                      </>
                    )}
                  </li>
                );

                return (
                  <div style={{ padding: "0 0 15px 0" }}>
                    <ul style={estiloLista}>{itens.map(itemLegenda)}</ul>
                    {itensComparacao.length > 0 && (
                      <ul style={{ ...estiloLista, marginTop: "8px" }}>
                        <li style={{ color: "#718096", fontWeight: 600 }}>Comparar com:</li>
                        {itensComparacao.map(itemLegenda)}
                      </ul>
                    )}
                  </div>
                );
              }}
            />

            {/* Áreas de cota (visão detalhada): desenhadas primeiro para ficarem
                atrás das séries; ocupam todo o eixo X e não alteram a escala Y
                (o domínio é fixo e a área vermelha vai até o topo dele) */}
            {detalhado && cotaInundacao !== null && (
              <ReferenceArea
                // Começa no 0 ou, se o eixo Y tiver parte negativa, na base do eixo
                y1={Math.min(0, dominioY[0])}
                y2={Math.min(limiteNormal, dominioY[1])}
                fill={COR_AREA_NORMAL}
                fillOpacity={OPACIDADE_AREA_COTA}
                stroke="none"
                ifOverflow="hidden"
              />
            )}
            {detalhado && cotaAtencao !== null && cotaAtencao < dominioY[1] && (
              <ReferenceArea
                y1={cotaAtencao}
                y2={Math.min(cotaInundacao, dominioY[1])}
                fill={COR_AREA_ATENCAO}
                fillOpacity={OPACIDADE_AREA_COTA}
                stroke="none"
                ifOverflow="hidden"
              />
            )}
            {detalhado && cotaInundacao !== null && cotaInundacao < dominioY[1] && (
              <ReferenceArea
                y1={cotaInundacao}
                y2={dominioY[1]}
                fill={COR_AREA_COTA}
                fillOpacity={OPACIDADE_AREA_COTA}
                stroke="none"
                ifOverflow="hidden"
              />
            )}

            {/* Linha: observado (usa observadoLinha, sem buracos internos) */}
            <Line
              type="monotone"
              dataKey="observadoLinha"
              name={isDefesaCivil ? "Observado - DC" : "Observado - CIEX"}
              stroke={isDefesaCivil ? "#F9A825" : "#ff7300"}
              strokeWidth={2.5}
              dot={false}
              connectNulls={false}
              isAnimationActive={false}
            />

            {/* Linha: observado HidroSens/UFPel (exclusiva da estação 7) */}
            {usaHidrosens(estacaoSelecionada.id) && (
              <Line
                type="monotone"
                dataKey="observadoHidrosens"
                name="Observado - HidroSens UFPel"
                stroke="#7B1FA2"
                strokeWidth={2.5}
                dot={false}
                connectNulls={true}
                isAnimationActive={false}
              />
            )}

            {/* Linha: previsão do TELEMAC sob a do modelo (aba Experimental) */}
            {modeloExperimental && (
              <Line
                type="linear"
                dataKey="previsaoTelemac"
                name="Previsão (TELEMAC)"
                stroke={COR_TELEMAC}
                strokeWidth={2.5}
                dot={false}
                connectNulls={true}
                isAnimationActive={false}
              />
            )}

            {/* Linha: previsão (do modelo, na aba Experimental) */}
            <Line
              type="linear"
              dataKey="previsao"
              name={rotuloPrevisao}
              stroke={corPrevisao}
              strokeWidth={2.5}
              dot={false}
              connectNulls={true}
            />

            {/* Linha tracejada: modelo sem a correção do offset (visão detalhada) */}
            {detalhado && offset !== null && mostrarSemCorrecao && (
              <Line
                type="linear"
                dataKey="previsaoSemCorrecao"
                name="Modelo sem correção"
                stroke="#2A3D59"
                strokeWidth={2}
                strokeDasharray="6 4"
                strokeOpacity={0.75}
                dot={false}
                connectNulls={true}
                isAnimationActive={false}
              />
            )}

            {/* Área: faixa em torno da previsão — intervalo de confiança (80 %,
                abre com o horizonte, no azul da previsão) ou ±MAE/±RMSE constante */}
            <Area
              type="monotone"
              dataKey="faixaErro"
              name={
                tipoFaixa === "intervalo"
                  ? `Intervalo de confiança (${NIVEL_CONFIANCA} %)`
                  : detalhado
                  ? "Faixa de erro"
                  : "Erro médio"
              }
              stroke={tipoFaixa === "intervalo" ? "#2A3D59" : "none"}
              strokeOpacity={0.35}
              strokeWidth={1}
              strokeDasharray={tipoFaixa === "intervalo" ? "3 3" : undefined}
              fill={tipoFaixa === "intervalo" ? "#2A3D59" : "#808080"}
              fillOpacity={tipoFaixa === "intervalo" ? 0.15 : 0.25}
              legendType="rect"
              connectNulls={true}
              isAnimationActive={false}
              // Visão detalhada: a faixa pode ser desligada pela legenda
              hide={detalhado && !mostrarFaixa}
            />

            {/* Linhas: previsões experimentais marcadas para comparação (visão detalhada) */}
            {Object.keys(seriesComparacao).map((id) => (
              <Line
                key={id}
                type="linear"
                dataKey={chaveComparacao(id)}
                name={buscarModelo(id)?.rotulo ?? id}
                stroke={corComparacao(id)}
                strokeWidth={2}
                dot={false}
                connectNulls={true}
                isAnimationActive={false}
              />
            ))}

            {/* Linha: cota de inundação (oculta para algumas estações; na visão
                detalhada a cota é representada pelas áreas de fundo) */}
            {!ocultarLinhaCota && !detalhado && (
              <Line
                type="linear"
                dataKey="cotaInundacao"
                name="Cota de Inundação"
                stroke="#2e7d32"
                strokeWidth={2.5}
                dot={false}
                activeDot={false}
                connectNulls={true}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
});

export default ChartNivel;