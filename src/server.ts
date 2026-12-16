import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { config } from './config.js';
import { buildReportXlsxBuffer } from './exporter.js';
import {
  buildFilteredHeatmapXlsxBuffer,
  filterHeatmapRows,
  HeatmapFileNotFoundError,
  InvalidDataFileError,
  listDataFiles,
  loadHeatmapData,
  resolveSafeDataFilePath,
} from './heatmap.js';
import { scrapeConcejoReport } from './scraper.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '..', 'public');

export const app = express();

app.use(express.static(publicDir));

app.get('/api/report/xlsx', async (_req, res) => {
  try {
    const summary = await scrapeConcejoReport(config);
    const buffer = await buildReportXlsxBuffer(summary.rows);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="reporte-concejo-barrancabermeja-2023.xlsx"',
    );
    res.send(buffer);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error generando reporte';
    res.status(500).json({ error: message });
  }
});

function getQueryString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function handleHeatmapError(error: unknown, res: express.Response, fallbackMessage: string): void {
  if (error instanceof InvalidDataFileError) {
    res.status(400).json({ error: error.message });
    return;
  }
  if (error instanceof HeatmapFileNotFoundError) {
    res.status(404).json({ error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : fallbackMessage;
  res.status(500).json({ error: message });
}

app.get('/api/data-files', async (_req, res) => {
  try {
    const result = await listDataFiles(config.dataDir);
    res.json(result);
  } catch (error) {
    handleHeatmapError(error, res, 'Error listando archivos de datos');
  }
});

app.get('/api/data-files/download', async (req, res) => {
  try {
    const fileName = getQueryString(req.query.file);
    if (!fileName) {
      res.status(400).json({ error: 'El parámetro "file" es obligatorio.' });
      return;
    }

    const safePath = await resolveSafeDataFilePath(fileName, config.dataDir);
    res.download(safePath, path.basename(safePath));
  } catch (error) {
    handleHeatmapError(error, res, 'Error descargando archivo de datos');
  }
});

app.get('/api/heatmap/data', async (req, res) => {
  try {
    const fileName = getQueryString(req.query.file);
    const dataset = await loadHeatmapData(fileName || undefined, config.dataDir);
    res.json(dataset);
  } catch (error) {
    handleHeatmapError(error, res, 'Error cargando datos del mapa de calor');
  }
});

app.get('/api/heatmap/export', async (req, res) => {
  try {
    const fileName = getQueryString(req.query.file);
    const comuna = getQueryString(req.query.comuna);
    const puesto = getQueryString(req.query.puesto);
    const barrio = getQueryString(req.query.barrio);

    const dataset = await loadHeatmapData(fileName || undefined, config.dataDir);
    const filteredRows = filterHeatmapRows(dataset.rows, { comuna, puesto, barrio });
    const buffer = await buildFilteredHeatmapXlsxBuffer(filteredRows);

    const baseName = dataset.fileName.replace(/\.xlsx$/i, '');
    const exportName = `${baseName}-filtrado.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${exportName}"`);
    res.send(buffer);
  } catch (error) {
    handleHeatmapError(error, res, 'Error exportando datos filtrados');
  }
});

const isDirectExecution =
  process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;

if (isDirectExecution) {
  app.listen(config.port, () => {
    console.log(`Servidor escuchando en http://localhost:${config.port}`);
  });
}
