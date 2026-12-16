import type { AddressInfo } from 'node:net';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import {
  extractCandidateVotes,
  extractComunasAndPuestos,
  fetchResultByAmb,
  getNomenclator,
  normalizeText,
  rankRows,
  scrapeConcejoReport,
  type ResultJson,
} from '../src/scraper.js';
import { app } from '../src/server.js';

function normalizePuestoForCompare(name: string): string {
  return normalizeText(name)
    .replace(/[.\-]+/g, ' ')
    .replace(/\bTEC\b/g, 'TECNICO')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('Concejo Barrancabermeja 2023 - Reporte', () => {
  it('normaliza texto sin tildes y deduplica partotabla repetido y calcula Rank', () => {
    expect(normalizeText('  Cárlos   Albérto  Móra Carrasquilla ')).toBe(
      'CARLOS ALBERTO MORA CARRASQUILLA',
    );
    expect(normalizeText('INSTITUTO ANTONIO NARIÑO')).toBe('INSTITUTO ANTONIO NARINO');

    const duplicatedResult: ResultJson = {
      camaras: [
        {
          partotabla: [
            {
              act: {
                codpar: '288',
                nompar: 'ENERGIA NUEVA',
                cantotabla: [
                  {
                    codcan: '13',
                    nomcan: 'Cárlos Alberto',
                    apecan: 'Móra Carrasquilla',
                    vot: '25',
                  },
                ],
              },
            },
            {
              act: {
                codpar: '288',
                nompar: 'ENERGIA NUEVA',
                cantotabla: [
                  {
                    codcan: '13',
                    nomcan: 'CARLOS ALBERTO',
                    apecan: 'MORA CARRASQUILLA',
                    vot: '999',
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    expect(extractCandidateVotes(duplicatedResult, config)).toBe(25);

    const ranked = rankRows([
      { comuna: '2', puesto: 'PUESTO B', votos: 10 },
      { comuna: '1', puesto: 'PUESTO Z', votos: 10 },
      { comuna: '3', puesto: 'PUESTO A', votos: 30 },
      { comuna: '1', puesto: 'PUESTO A', votos: 10 },
    ]);

    expect(ranked).toEqual([
      { rank: 1, comuna: '3', puesto: 'PUESTO A', votos: 30 },
      { rank: 2, comuna: '1', puesto: 'PUESTO A', votos: 10 },
      { rank: 3, comuna: '1', puesto: 'PUESTO Z', votos: 10 },
      { rank: 4, comuna: '2', puesto: 'PUESTO B', votos: 10 },
    ]);
  });

  it('integracion real Comuna 1: exactamente 9 puestos y suma = 144 votos', async () => {
    const summary = await scrapeConcejoReport(config);
    const comuna1Rows = summary.rows.filter((row) => row.comuna === '1');

    expect(comuna1Rows).toHaveLength(9);

    const expected: Record<string, number> = {
      'COL. DE LAS AMERICAS': 1,
      'COL INTECOBA': 30,
      'COL JHON F KENNEDY': 10,
      'COL JHON F KENNEDY - D': 13,
      'COL JHON F KENNEDY -F': 16,
      'COL JOSE PRUDENCIO PADILLA -D': 33,
      'COL SANTA TERESITA': 22,
      'INST TECNICO SUPERIOR INDUSTRIAL - SEDE C': 1,
      'INSTITUTO ANTONIO NARIÑO': 18,
    };

    const actualByNormalizedName = new Map(
      comuna1Rows.map((row) => [normalizePuestoForCompare(row.puesto), row.votos]),
    );

    for (const [expectedName, expectedVotes] of Object.entries(expected)) {
      const normalized = normalizePuestoForCompare(expectedName);
      expect(actualByNormalizedName.get(normalized)).toBe(expectedVotes);
    }

    const comuna1Total = comuna1Rows.reduce((sum, row) => sum + row.votos, 0);
    expect(comuna1Total).toBe(144);
  }, 30000);

  it('integridad global: 13 comunas, 0 puestos duplicados y suma total igual a 27019.json', async () => {
    const nomenclator = await getNomenclator(config);
    const { comunasCount, puestos } = extractComunasAndPuestos(nomenclator, config);

    expect(comunasCount).toBe(13);

    const uniqueAmbSet = new Set(puestos.map((p) => p.puestoAmb));
    expect(uniqueAmbSet.size).toBe(puestos.length);

    const summary = await scrapeConcejoReport(config);
    expect(summary.totalComunas).toBe(13);
    expect(summary.totalPuestos).toBe(puestos.length);
    expect(summary.rows).toHaveLength(puestos.length);

    const municipioResult = await fetchResultByAmb(config.municipioAmb, config);
    const municipioVotes = extractCandidateVotes(municipioResult, config);

    console.log(
      `[INTEGRITY] comunas=${summary.totalComunas} puestos=${summary.totalPuestos} sumaPuestos=${summary.totalVotos} municipio27019=${municipioVotes}`,
    );

    expect(summary.totalVotos).toBe(municipioVotes);
  }, 30000);

  it('HTTP GET /api/report/xlsx devuelve Excel valido con 4 columnas y filas reales', async () => {
    const summary = await scrapeConcejoReport(config);

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });

    try {
      const address = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${address.port}/api/report/xlsx`);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );

      const arrayBuffer = await response.arrayBuffer();
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(arrayBuffer);

      const worksheet = workbook.worksheets[0];
      expect(worksheet).toBeDefined();
      if (!worksheet) return;

      const headerRow = worksheet.getRow(1);
      expect(headerRow.values).toEqual([
        undefined,
        'Rank',
        'Comuna',
        'Puesto de votación',
        'Votos',
      ]);

      expect(worksheet.columnCount).toBe(4);
      expect(worksheet.rowCount).toBe(summary.rows.length + 1);

      const firstDataRow = worksheet.getRow(2);
      expect(firstDataRow.getCell(1).value).toBe(1);
      expect(typeof firstDataRow.getCell(4).value).toBe('number');
      expect(firstDataRow.getCell(4).value).toBe(summary.rows[0]?.votos);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  }, 30000);
});
