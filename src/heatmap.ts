import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { config } from './config.js';

export interface HeatmapRow {
  rank: number;
  comuna: string;
  puesto: string;
  votos: number;
  barrio: string;
  direccion: string;
  lat: number;
  lng: number;
}

export interface HeatmapDataset {
  fileName: string;
  totalVotos: number;
  totalPuestos: number;
  rows: HeatmapRow[];
}

export interface DataFilesResult {
  defaultFile: string | null;
  files: string[];
}

export interface HeatmapFilters {
  comuna?: string;
  puesto?: string;
  barrio?: string;
}

export class HeatmapFileNotFoundError extends Error {
  constructor(filePath: string) {
    super(`No se encontró el archivo de mapa de calor en la ruta esperada: ${filePath}`);
    this.name = 'HeatmapFileNotFoundError';
  }
}

export class InvalidDataFileError extends Error {
  constructor(fileName: string) {
    super(`Nombre de archivo inválido o no permitido: ${fileName}`);
    this.name = 'InvalidDataFileError';
  }
}

function resolveDataDir(dataDir: string = config.dataDir): string {
  return path.isAbsolute(dataDir) ? dataDir : path.resolve(process.cwd(), dataDir);
}

export async function listDataFiles(dataDir: string = config.dataDir): Promise<DataFilesResult> {
  const resolvedDir = resolveDataDir(dataDir);
  let entries;
  try {
    entries = await fs.readdir(resolvedDir, { withFileTypes: true });
  } catch {
    return { defaultFile: null, files: [] };
  }

  const files = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        !entry.name.startsWith('~$') &&
        entry.name.toLowerCase().endsWith('.xlsx'),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'es'));

  const defaultMatch = files.find((file) => /default$/i.test(file.slice(0, -5)));
  const defaultFile = defaultMatch ?? files[0] ?? null;

  return { defaultFile, files };
}

export async function resolveSafeDataFilePath(
  fileName: string,
  dataDir: string = config.dataDir,
): Promise<string> {
  const trimmed = typeof fileName === 'string' ? fileName.trim() : '';
  if (
    !trimmed ||
    path.basename(trimmed) !== trimmed ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.startsWith('~$') ||
    !trimmed.toLowerCase().endsWith('.xlsx')
  ) {
    throw new InvalidDataFileError(String(fileName ?? ''));
  }

  const resolvedDir = resolveDataDir(dataDir);
  const resolvedPath = path.resolve(resolvedDir, trimmed);

  if (path.dirname(resolvedPath) !== resolvedDir) {
    throw new InvalidDataFileError(trimmed);
  }

  try {
    await fs.access(resolvedPath);
  } catch {
    throw new HeatmapFileNotFoundError(trimmed);
  }

  return resolvedPath;
}

type CanonicalColumn =
  | 'rank'
  | 'comuna'
  | 'puesto'
  | 'votos'
  | 'barrio'
  | 'direccion'
  | 'lat'
  | 'lng';

function normalizeHeader(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

const HEADER_ALIASES: Record<string, CanonicalColumn> = {
  rank: 'rank',
  comuna: 'comuna',
  'puesto de votacion': 'puesto',
  votos: 'votos',
  'barrio corregimiento': 'barrio',
  barrio: 'barrio',
  direccion: 'direccion',
  latitud: 'lat',
  longitud: 'lng',
};

export function extractCellValue(value: ExcelJS.CellValue): string | number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return value;
  }
  if (typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    if ('result' in value) {
      return extractCellValue(value.result as ExcelJS.CellValue);
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? '').join('');
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text;
    }
  }
  return String(value);
}

function parseCoordinate(value: string | number | null): number | null {
  if (value === null) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const normalized = value.trim().replace(',', '.');
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseNonNegativeInt(value: string | number | null): number {
  if (value === null) return 0;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
  }
  const cleaned = value.trim().replace(',', '.');
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

function cleanText(value: string | number | null): string {
  if (value === null) return '';
  return String(value).trim();
}

export async function loadHeatmapData(
  fileName?: string,
  dataDir: string = config.dataDir,
): Promise<HeatmapDataset> {
  let resolvedPath: string;
  let displayFileName: string;

  if (!fileName) {
    const { defaultFile } = await listDataFiles(dataDir);
    if (!defaultFile) {
      throw new HeatmapFileNotFoundError(path.join(dataDir, '*.xlsx'));
    }
    resolvedPath = await resolveSafeDataFilePath(defaultFile, dataDir);
    displayFileName = defaultFile;
  } else if (path.isAbsolute(fileName) || fileName === config.heatmapFilePath) {
    resolvedPath = path.isAbsolute(fileName)
      ? fileName
      : path.resolve(process.cwd(), fileName);
    displayFileName = path.basename(fileName);
    try {
      await fs.access(resolvedPath);
    } catch {
      throw new HeatmapFileNotFoundError(fileName);
    }
  } else {
    resolvedPath = await resolveSafeDataFilePath(fileName, dataDir);
    displayFileName = path.basename(resolvedPath);
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(resolvedPath);

  const worksheet = workbook.worksheets[0];
  if (!worksheet || worksheet.rowCount < 2) {
    return {
      fileName: displayFileName,
      totalVotos: 0,
      totalPuestos: 0,
      rows: [],
    };
  }

  const colMap = new Map<number, CanonicalColumn>();
  const headerRow = worksheet.getRow(1);
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const rawHeader = cleanText(extractCellValue(cell.value));
    const canonical = HEADER_ALIASES[normalizeHeader(rawHeader)];
    if (canonical) {
      colMap.set(colNumber, canonical);
    }
  });

  const rows: HeatmapRow[] = [];

  for (let rowIdx = 2; rowIdx <= worksheet.rowCount; rowIdx++) {
    const row = worksheet.getRow(rowIdx);
    const rawRecord: Partial<Record<CanonicalColumn, string | number | null>> = {};

    for (const [colNumber, canonical] of colMap.entries()) {
      rawRecord[canonical] = extractCellValue(row.getCell(colNumber).value);
    }

    const comunaRaw = cleanText(rawRecord.comuna ?? null);
    const puesto = cleanText(rawRecord.puesto ?? null);

    // Discard empty rows and summary rows (e.g. Comuna === "Total")
    if (!comunaRaw && !puesto) continue;
    if (normalizeHeader(comunaRaw) === 'total') continue;

    const lat = parseCoordinate(rawRecord.lat ?? null);
    const lng = parseCoordinate(rawRecord.lng ?? null);
    if (lat === null || lng === null) continue;

    const comuna = comunaRaw.replace(/^COMUNA\s+/i, '').trim();
    if (!comuna || !puesto) continue;

    const barrioRaw = cleanText(rawRecord.barrio ?? null);
    const barrio = barrioRaw.length > 0 ? barrioRaw : 'Sin barrio registrado';
    const direccion = cleanText(rawRecord.direccion ?? null);
    const rank = parseNonNegativeInt(rawRecord.rank ?? null);
    const votos = parseNonNegativeInt(rawRecord.votos ?? null);

    rows.push({
      rank,
      comuna,
      puesto,
      votos,
      barrio,
      direccion,
      lat,
      lng,
    });
  }

  const totalVotos = rows.reduce((sum, item) => sum + item.votos, 0);

  return {
    fileName: displayFileName,
    totalVotos,
    totalPuestos: rows.length,
    rows,
  };
}

export function filterHeatmapRows(rows: HeatmapRow[], filters: HeatmapFilters = {}): HeatmapRow[] {
  const comuna = filters.comuna ?? '';
  const puesto = filters.puesto ?? '';
  const barrio = filters.barrio ?? '';

  return rows.filter((row) => {
    if (comuna && row.comuna !== comuna) return false;
    if (puesto && row.puesto !== puesto) return false;
    if (barrio && row.barrio !== barrio) return false;
    return true;
  });
}

export async function buildFilteredHeatmapXlsxBuffer(rows: HeatmapRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Mapa de Calor');

  const headers = [
    'Rank',
    'Comuna',
    'Puesto de votación',
    'Votos',
    'Barrio / Corregimiento',
    'Direccion',
    'Latitud',
    'Longitud',
  ];

  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true };

  for (const row of rows) {
    sheet.addRow([
      row.rank,
      row.comuna,
      row.puesto,
      row.votos,
      row.barrio,
      row.direccion,
      row.lat,
      row.lng,
    ]);
  }

  sheet.columns.forEach((column, idx) => {
    let maxLength = headers[idx]?.length ?? 10;
    column.eachCell?.({ includeEmpty: false }, (cell) => {
      const len = String(cell.value ?? '').length;
      if (len > maxLength) {
        maxLength = len;
      }
    });
    column.width = Math.min(Math.max(maxLength + 3, 10), 48);
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
