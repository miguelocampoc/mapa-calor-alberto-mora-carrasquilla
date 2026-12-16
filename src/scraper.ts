import { config, type AppConfig } from './config.js';

export interface ReportRow {
  rank: number;
  comuna: string;
  puesto: string;
  votos: number;
}

export interface UnrankedReportRow {
  comuna: string;
  puesto: string;
  votos: number;
}

export interface AmbitoNode {
  i: number;
  n: string;
  c: string;
  l: number;
  h?: number[];
}

export interface NomenclatorData {
  ambitos: Record<string, AmbitoNode[]>;
}

export interface CandidatoTabla {
  codcan?: string;
  nomcan?: string;
  apecan?: string;
  vot?: string | number;
}

export interface PartidoTabla {
  act?: {
    codpar?: string;
    nompar?: string;
    cantotabla?: CandidatoTabla[];
  };
}

export interface ResultJson {
  camaras?: Array<{
    partotabla?: PartidoTabla[];
  }>;
}

export interface PuestoTarget {
  comuna: string;
  comunaRaw: string;
  comunaAmb: string;
  puesto: string;
  puestoAmb: string;
}

export interface ScrapeSummary {
  rows: ReportRow[];
  totalComunas: number;
  totalPuestos: number;
  totalVotos: number;
}

let cachedNomenclator: NomenclatorData | null = null;
let inflightNomenclator: Promise<NomenclatorData> | null = null;

export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function cleanComunaName(raw: string): string {
  return raw.trim().replace(/^COMUNA\s+/i, '');
}

async function fetchJsonWithRetry<T>(
  url: string,
  maxRetries = config.maxRetries,
  baseDelayMs = config.retryBaseDelayMs,
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} fetching ${url}`);
      }
      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
      if (attempt < maxRetries) {
        const delay = baseDelayMs * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function getNomenclator(cfg: AppConfig = config): Promise<NomenclatorData> {
  if (cachedNomenclator) {
    return cachedNomenclator;
  }
  if (!inflightNomenclator) {
    inflightNomenclator = fetchJsonWithRetry<NomenclatorData>(
      cfg.nomenclatorUrl,
      cfg.maxRetries,
      cfg.retryBaseDelayMs,
    )
      .then((data) => {
        cachedNomenclator = data;
        return data;
      })
      .finally(() => {
        inflightNomenclator = null;
      });
  }
  return inflightNomenclator;
}

export function clearNomenclatorCache(): void {
  cachedNomenclator = null;
  inflightNomenclator = null;
}

export function extractComunasAndPuestos(
  nomenclator: NomenclatorData,
  cfg: AppConfig = config,
): { comunasCount: number; puestos: PuestoTarget[] } {
  const nodes = nomenclator.ambitos[cfg.corporacionKey] ?? [];
  const byId = new Map<number, AmbitoNode>(nodes.map((node) => [node.i, node]));

  const municipio = nodes.find((node) => node.c === cfg.municipioAmb);
  if (!municipio) {
    throw new Error(`Municipio ${cfg.municipioAmb} not found in nomenclator`);
  }

  const comunaNodes = (municipio.h ?? [])
    .map((id) => byId.get(id))
    .filter((node): node is AmbitoNode => node !== undefined && node.l === cfg.comunaLevel);

  const puestos: PuestoTarget[] = [];
  for (const comunaNode of comunaNodes) {
    const comunaClean = cleanComunaName(comunaNode.n);
    const childIds = comunaNode.h ?? [];
    for (const childId of childIds) {
      const puestoNode = byId.get(childId);
      if (!puestoNode) continue;
      puestos.push({
        comuna: comunaClean,
        comunaRaw: comunaNode.n,
        comunaAmb: comunaNode.c,
        puesto: puestoNode.n.trim(),
        puestoAmb: puestoNode.c,
      });
    }
  }

  return {
    comunasCount: comunaNodes.length,
    puestos,
  };
}

export function extractCandidateVotes(result: ResultJson, cfg: AppConfig = config): number {
  const partotabla = result.camaras?.[0]?.partotabla ?? [];
  const seenCodpar = new Set<string>();
  const targetCandidate = normalizeText(cfg.candidatoNombre);

  for (const entry of partotabla) {
    const codpar = entry.act?.codpar;
    if (!codpar) continue;

    // Registraduria JSON duplicates each codpar twice; keep only the first occurrence.
    if (seenCodpar.has(codpar)) continue;
    seenCodpar.add(codpar);

    if (codpar !== cfg.codpar) continue;

    const candidates = entry.act?.cantotabla ?? [];
    const match = candidates.find((candidate) => {
      const fullName = normalizeText(`${candidate.nomcan ?? ''} ${candidate.apecan ?? ''}`);
      return fullName === targetCandidate && candidate.codcan === cfg.candidatoCodcan;
    });

    if (!match || match.vot === undefined || match.vot === null) {
      return 0;
    }

    const parsed = Number(match.vot);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

export function rankRows(rows: UnrankedReportRow[]): ReportRow[] {
  const sorted = [...rows].sort((a, b) => {
    if (b.votos !== a.votos) {
      return b.votos - a.votos;
    }
    const comunaCmp = a.comuna.localeCompare(b.comuna, 'es', { numeric: true });
    if (comunaCmp !== 0) {
      return comunaCmp;
    }
    return a.puesto.localeCompare(b.puesto, 'es');
  });

  return sorted.map((row, index) => ({
    rank: index + 1,
    comuna: row.comuna,
    puesto: row.puesto,
    votos: row.votos,
  }));
}

export async function runConcurrentQueue<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++;
      const item = items[currentIndex];
      if (item === undefined) break;
      results[currentIndex] = await worker(item, currentIndex);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export async function fetchResultByAmb(amb: string, cfg: AppConfig = config): Promise<ResultJson> {
  const url = `${cfg.resultsBaseUrl}/${amb}.json`;
  return fetchJsonWithRetry<ResultJson>(url, cfg.maxRetries, cfg.retryBaseDelayMs);
}

export async function scrapeConcejoReport(cfg: AppConfig = config): Promise<ScrapeSummary> {
  const nomenclator = await getNomenclator(cfg);
  const { comunasCount, puestos } = extractComunasAndPuestos(nomenclator, cfg);

  const unrankedRows = await runConcurrentQueue(puestos, cfg.concurrency, async (target) => {
    const result = await fetchResultByAmb(target.puestoAmb, cfg);
    const votos = extractCandidateVotes(result, cfg);
    return {
      comuna: target.comuna,
      puesto: target.puesto,
      votos,
    };
  });

  const rows = rankRows(unrankedRows);
  const totalVotos = rows.reduce((sum, row) => sum + row.votos, 0);

  return {
    rows,
    totalComunas: comunasCount,
    totalPuestos: puestos.length,
    totalVotos,
  };
}
