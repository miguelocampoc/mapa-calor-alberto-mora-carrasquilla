import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  aggregateByComuna,
  applyFilterChange,
  computeStats,
  filterDataset,
  getFilterOptions,
  sortComunas,
} from '../public/js/data-engine.js';
import { config } from '../src/config.js';
import {
  HeatmapFileNotFoundError,
  InvalidDataFileError,
  listDataFiles,
  loadHeatmapData,
  resolveSafeDataFilePath,
  type HeatmapRow,
} from '../src/heatmap.js';
import { app } from '../src/server.js';

async function createTempHeatmapXlsx(filePath: string): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Mapa');

  sheet.addRow([
    'Rank',
    'Comuna',
    'Puesto de votación',
    'Votos',
    'Barrio / Corregimiento',
    'Dirección',
    'Latitud',
    'Longitud',
  ]);

  // Row with richText, formula, and comma decimal coordinates
  sheet.addRow([
    1,
    'COMUNA 1',
    { richText: [{ text: 'COL ' }, { text: 'INTECOBA' }] },
    { formula: '20+10', result: 30 },
    'COLOMBIA',
    'CL 50 # 10-20',
    '7,0650',
    '-73,8550',
  ]);

  // Row with empty barrio & empty direccion
  sheet.addRow([
    2,
    '1',
    'COL SANTA TERESITA',
    20,
    '',
    null,
    7.07,
    -73.86,
  ]);

  // Comuna 10 (to test numeric vs string sorting) and 0 votes
  sheet.addRow([
    3,
    '2',
    'PUESTO COMUNA 2 A',
    0,
    'GALAN',
    'CR 5 # 1-1',
    7.08,
    -73.84,
  ]);

  sheet.addRow([
    4,
    '2',
    'PUESTO COMUNA 2 B',
    0,
    'GALAN',
    'CR 6 # 2-2',
    7.1,
    -73.82,
  ]);

  sheet.addRow([
    5,
    'CORREGIMIENTO EL CENTRO',
    'PUESTO EL CENTRO',
    10,
    'EL CENTRO',
    '',
    6.95,
    -73.75,
  ]);

  // Summary row -> must be discarded
  sheet.addRow([null, 'Total', '', 60, '', '', null, null]);

  // Empty row -> must be discarded
  sheet.addRow([null, null, null, null, null, null, null, null]);

  // Row without coordinates -> must be discarded
  sheet.addRow([6, '3', 'PUESTO SIN COORDS', 5, 'MIRAMAR', '', '', '']);

  await workbook.xlsx.writeFile(filePath);
}

describe('Mapa de Calor - Backend y Data Engine', () => {
  const realFilePath = path.resolve(process.cwd(), config.heatmapFilePath);
  const realFileExists = fs.existsSync(realFilePath);

  let tempDir = '';
  let tempXlsxPath = '';

  beforeAll(async () => {
    tempDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'heatmap-test-'));
    tempXlsxPath = path.join(tempDir, 'defect-heat-map.xlsx');
    await createTempHeatmapXlsx(tempXlsxPath);
  });

  afterAll(async () => {
    if (tempDir) {
      await fsPromises.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('lee y limpia correctamente el archivo .xlsx (real si existe o temporal)', async () => {
    if (realFileExists) {
      const dataset = await loadHeatmapData(config.heatmapFilePath);
      const comunasUnicas = new Set(dataset.rows.map((r) => r.comuna));
      const sinBarrio = dataset.rows.filter((r) => r.barrio === 'Sin barrio registrado');

      console.log(
        `[HEATMAP REAL] puestos=${dataset.totalPuestos} comunas=${comunasUnicas.size} votos=${dataset.totalVotos} sinBarrio=${sinBarrio.length}`,
      );

      expect(dataset.fileName).toBe('defect-heat-map.xlsx');
      expect(dataset.totalPuestos).toBe(66);
      expect(comunasUnicas.size).toBe(13);
      expect(dataset.totalVotos).toBe(720);
      expect(sinBarrio.length).toBe(9);
      expect(dataset.rows.some((r) => r.comuna.toLowerCase() === 'total')).toBe(false);
    } else {
      await expect(loadHeatmapData(config.heatmapFilePath)).rejects.toThrow(
        HeatmapFileNotFoundError,
      );

      const dataset = await loadHeatmapData(tempXlsxPath);
      expect(dataset.fileName).toBe('defect-heat-map.xlsx');
      expect(dataset.totalPuestos).toBe(5);
      expect(dataset.totalVotos).toBe(60);

      expect(dataset.rows[0]).toEqual({
        rank: 1,
        comuna: '1',
        puesto: 'COL INTECOBA',
        votos: 30,
        barrio: 'COLOMBIA',
        direccion: 'CL 50 # 10-20',
        lat: 7.065,
        lng: -73.855,
      });

      expect(dataset.rows[1]?.barrio).toBe('Sin barrio registrado');
      expect(dataset.rows[1]?.direccion).toBe('');
      expect(dataset.rows.some((r) => r.comuna.toLowerCase() === 'total')).toBe(false);
    }
  });

  it('cascada de filtros en data-engine.js (Comuna -> Puesto/Barrio, Puesto -> sync, Barrio -> Puestos)', () => {
    const sampleRows: HeatmapRow[] = [
      { rank: 1, comuna: '1', puesto: 'COL INTECOBA', votos: 30, barrio: 'COLOMBIA', direccion: '', lat: 7.06, lng: -73.85 },
      { rank: 2, comuna: '1', puesto: 'COL SANTA TERESITA', votos: 22, barrio: 'BUENOS AIRES', direccion: '', lat: 7.07, lng: -73.86 },
      { rank: 3, comuna: '2', puesto: 'PUESTO GALAN', votos: 10, barrio: 'GALAN', direccion: '', lat: 7.08, lng: -73.84 },
      { rank: 4, comuna: '10', puesto: 'PUESTO 10', votos: 5, barrio: 'GALAN', direccion: '', lat: 7.09, lng: -73.83 },
      { rank: 5, comuna: 'CORREGIMIENTO EL CENTRO', puesto: 'PUESTO CENTRO', votos: 8, barrio: 'EL CENTRO', direccion: '', lat: 6.95, lng: -73.75 },
    ];

    expect(sortComunas(['CORREGIMIENTO EL CENTRO', '10', '2', '1'])).toEqual([
      '1',
      '2',
      '10',
      'CORREGIMIENTO EL CENTRO',
    ]);

    // Elegir Comuna -> filtra puestos y barrios
    const comuna1Opts = getFilterOptions(sampleRows, { comuna: '1' });
    expect(comuna1Opts.puestos).toEqual(['COL INTECOBA', 'COL SANTA TERESITA']);
    expect(comuna1Opts.barrios).toEqual(['BUENOS AIRES', 'COLOMBIA']);

    // Elegir Puesto -> sincroniza Comuna y Barrio
    const synced = applyFilterChange(
      sampleRows,
      { comuna: '', puesto: '', barrio: '' },
      'puesto',
      'PUESTO GALAN',
    );
    expect(synced).toEqual({
      comuna: '2',
      puesto: 'PUESTO GALAN',
      barrio: 'GALAN',
    });

    // Elegir Barrio -> filtra puestos respetando comuna activa
    const barrioGalanAll = getFilterOptions(sampleRows, { barrio: 'GALAN' });
    expect(barrioGalanAll.puestos).toEqual(['PUESTO 10', 'PUESTO GALAN']);

    const barrioGalanComuna2 = getFilterOptions(sampleRows, { comuna: '2', barrio: 'GALAN' });
    expect(barrioGalanComuna2.puestos).toEqual(['PUESTO GALAN']);

    const filtered = filterDataset(sampleRows, { comuna: '1', barrio: 'COLOMBIA' });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.puesto).toBe('COL INTECOBA');
  });

  it('agregacion por comuna (incluyendo 0 votos) y endpoint HTTP GET /api/heatmap/data', async () => {
    const rows: HeatmapRow[] = [
      { rank: 1, comuna: '1', puesto: 'A', votos: 30, barrio: 'B1', direccion: '', lat: 7.0, lng: -73.0 },
      { rank: 2, comuna: '1', puesto: 'B', votos: 10, barrio: 'B2', direccion: '', lat: 7.4, lng: -73.4 },
      { rank: 3, comuna: '2', puesto: 'C', votos: 0, barrio: 'B3', direccion: '', lat: 7.1, lng: -73.1 },
      { rank: 4, comuna: '2', puesto: 'D', votos: 0, barrio: 'B3', direccion: '', lat: 7.3, lng: -73.3 },
    ];

    const aggregated = aggregateByComuna(rows);
    expect(aggregated).toHaveLength(2);

    // Weighted centroid for comuna 1: (7.0*30 + 7.4*10)/40 = 7.1
    expect(aggregated[0]?.comuna).toBe('1');
    expect(aggregated[0]?.totalVotos).toBe(40);
    expect(aggregated[0]?.lat).toBeCloseTo(7.1, 6);
    expect(aggregated[0]?.lng).toBeCloseTo(-73.1, 6);

    // Arithmetic average for comuna 2 (0 votes): (7.1 + 7.3)/2 = 7.2
    expect(aggregated[1]?.comuna).toBe('2');
    expect(aggregated[1]?.totalVotos).toBe(0);
    expect(aggregated[1]?.lat).toBeCloseTo(7.2, 6);
    expect(aggregated[1]?.lng).toBeCloseTo(-73.2, 6);

    const stats = computeStats(rows.slice(0, 2), rows);
    expect(stats.totalVotos).toBe(40);
    expect(stats.porcentajeDelTotal).toBe(100);
    expect(stats.totalPuestos).toBe(2);
    expect(stats.topPuesto?.puesto).toBe('A');

    // Test HTTP endpoint with temp dir
    const originalDataDir = config.dataDir;
    config.dataDir = tempDir;

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });

    try {
      const address = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${address.port}/api/heatmap/data`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        fileName: string;
        totalVotos: number;
        totalPuestos: number;
        rows: HeatmapRow[];
      };
      expect(body.fileName).toBe('defect-heat-map.xlsx');
      expect(body.totalPuestos).toBe(5);
      expect(body.totalVotos).toBe(60);
      expect(body.rows).toHaveLength(5);
    } finally {
      config.dataDir = originalDataDir;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('listDataFiles() detecta .xlsx, ignora temporales ~$ y elige el terminado en default', async () => {
    const multiDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'heatmap-multi-'));
    try {
      await createTempHeatmapXlsx(path.join(multiDir, 'zeta.xlsx'));
      await createTempHeatmapXlsx(path.join(multiDir, 'alfa-Default.xlsx'));
      await createTempHeatmapXlsx(path.join(multiDir, '~$temp.xlsx'));
      await fsPromises.writeFile(path.join(multiDir, 'notas.txt'), 'ignorar');

      const result = await listDataFiles(multiDir);
      expect(result.files).toEqual(['alfa-Default.xlsx', 'zeta.xlsx']);
      expect(result.defaultFile).toBe('alfa-Default.xlsx');
    } finally {
      await fsPromises.rm(multiDir, { recursive: true, force: true });
    }
  });

  it('bloquea path traversal (../) en lectura y descarga', async () => {
    await expect(resolveSafeDataFilePath('../secret.xlsx', tempDir)).rejects.toThrow(
      InvalidDataFileError,
    );
    await expect(resolveSafeDataFilePath('sub/file.xlsx', tempDir)).rejects.toThrow(
      InvalidDataFileError,
    );
    await expect(resolveSafeDataFilePath('no-es-excel.txt', tempDir)).rejects.toThrow(
      InvalidDataFileError,
    );
    await expect(loadHeatmapData('../secret.xlsx', tempDir)).rejects.toThrow(
      InvalidDataFileError,
    );

    const originalDataDir = config.dataDir;
    config.dataDir = tempDir;
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });

    try {
      const address = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${address.port}`;

      const dataRes = await fetch(`${base}/api/heatmap/data?file=../secret.xlsx`);
      expect(dataRes.status).toBe(400);

      const dlRes = await fetch(`${base}/api/data-files/download?file=../../package.json`);
      expect(dlRes.status).toBe(400);

      const missingRes = await fetch(`${base}/api/data-files/download?file=inexistente.xlsx`);
      expect(missingRes.status).toBe(404);
    } finally {
      config.dataDir = originalDataDir;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('calcula comunaLider y barrioLider en computeStats() priorizando barrios reales', () => {
    const rows: HeatmapRow[] = [
      { rank: 1, comuna: '1', puesto: 'P1', votos: 80, barrio: 'Sin barrio registrado', direccion: '', lat: 7.06, lng: -73.85 },
      { rank: 2, comuna: '1', puesto: 'P2', votos: 20, barrio: 'COLOMBIA', direccion: '', lat: 7.07, lng: -73.86 },
      { rank: 3, comuna: '3', puesto: 'P3', votos: 50, barrio: 'LA FLORESTA', direccion: '', lat: 7.08, lng: -73.84 },
      { rank: 4, comuna: '3', puesto: 'P4', votos: 75, barrio: 'LA FLORESTA', direccion: '', lat: 7.09, lng: -73.83 },
    ];

    const stats = computeStats(rows, rows);
    expect(stats.comunaLider).toEqual({ nombre: '3', votos: 125 });
    expect(stats.barrioLider).toEqual({ nombre: 'LA FLORESTA', votos: 125 });

    // Si solo hay votos en comuna 1, debe priorizar COLOMBIA (20) sobre Sin barrio registrado (80)
    const comuna1Stats = computeStats(rows.slice(0, 2), rows);
    expect(comuna1Stats.comunaLider).toEqual({ nombre: '1', votos: 100 });
    expect(comuna1Stats.barrioLider).toEqual({ nombre: 'COLOMBIA', votos: 20 });

    // Si solo existe Sin barrio registrado, lo devuelve como fallback
    const onlyUnregistered = computeStats([rows[0]!], rows);
    expect(onlyUnregistered.barrioLider).toEqual({ nombre: 'Sin barrio registrado', votos: 80 });
  });

  it('endpoints GET /api/data-files, /api/data-files/download y /api/heatmap/export respetan filtros', async () => {
    const multiDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'heatmap-api-'));
    await createTempHeatmapXlsx(path.join(multiDir, 'fuente-a.xlsx'));
    await createTempHeatmapXlsx(path.join(multiDir, 'fuente-b-default.xlsx'));

    const originalDataDir = config.dataDir;
    config.dataDir = multiDir;

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });

    try {
      const address = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${address.port}`;

      // 1. /api/data-files
      const filesRes = await fetch(`${base}/api/data-files`);
      expect(filesRes.status).toBe(200);
      const filesBody = (await filesRes.json()) as { defaultFile: string; files: string[] };
      expect(filesBody).toEqual({
        defaultFile: 'fuente-b-default.xlsx',
        files: ['fuente-a.xlsx', 'fuente-b-default.xlsx'],
      });

      // 2. /api/data-files/download
      const dlRes = await fetch(`${base}/api/data-files/download?file=fuente-a.xlsx`);
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers.get('content-disposition')).toContain('attachment');
      expect(dlRes.headers.get('content-disposition')).toContain('fuente-a.xlsx');
      const dlBuffer = Buffer.from(await dlRes.arrayBuffer());
      expect(dlBuffer.byteLength).toBeGreaterThan(0);

      // 3. /api/heatmap/export with comuna=1&barrio=COLOMBIA
      const exportRes = await fetch(
        `${base}/api/heatmap/export?file=fuente-b-default.xlsx&comuna=1&barrio=COLOMBIA`,
      );
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('content-disposition')).toContain('attachment');

      const exportArrayBuffer = await exportRes.arrayBuffer();
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(exportArrayBuffer);
      const sheet = workbook.worksheets[0];
      expect(sheet).toBeDefined();
      expect(sheet?.rowCount).toBe(2); // 1 header + 1 filtered row
      expect(sheet?.getRow(1).font?.bold).toBe(true);
      expect(sheet?.getRow(1).getCell(3).value).toBe('Puesto de votación');
      expect(sheet?.getRow(2).getCell(2).value).toBe('1');
      expect(sheet?.getRow(2).getCell(3).value).toBe('COL INTECOBA');
      expect(sheet?.getRow(2).getCell(4).value).toBe(30);
      expect(sheet?.getRow(2).getCell(5).value).toBe('COLOMBIA');
    } finally {
      config.dataDir = originalDataDir;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await fsPromises.rm(multiDir, { recursive: true, force: true });
    }
  });
});
