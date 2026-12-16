import type { HeatmapRow } from '../../src/heatmap.js';

export interface HeatmapFilters {
  comuna: string;
  puesto: string;
  barrio: string;
}

export interface FilterOptions {
  comunas: string[];
  puestos: string[];
  barrios: string[];
}

export interface ComunaAggregate {
  comuna: string;
  totalVotos: number;
  totalPuestos: number;
  barriosUnicos: number;
  topPuesto: { puesto: string; votos: number; barrio: string } | null;
  lat: number;
  lng: number;
}

export interface LeaderStat {
  nombre: string;
  votos: number;
}

export interface HeatmapStats {
  totalVotos: number;
  porcentajeDelTotal: number;
  totalPuestos: number;
  totalComunas: number;
  topPuesto: HeatmapRow | null;
  comunaLider: LeaderStat | null;
  barrioLider: LeaderStat | null;
}

export function sortComunas(comunas: string[]): string[];
export function applyFilterChange(
  rows: HeatmapRow[],
  currentFilters: Partial<HeatmapFilters>,
  changedField: keyof HeatmapFilters,
  newValue: string,
): HeatmapFilters;
export function getFilterOptions(
  rows: HeatmapRow[],
  filters?: Partial<HeatmapFilters>,
): FilterOptions;
export function filterDataset(
  rows: HeatmapRow[],
  filters?: Partial<HeatmapFilters>,
): HeatmapRow[];
export function aggregateByComuna(rows: HeatmapRow[]): ComunaAggregate[];
export function computeStats(filteredRows: HeatmapRow[], allRows: HeatmapRow[]): HeatmapStats;
