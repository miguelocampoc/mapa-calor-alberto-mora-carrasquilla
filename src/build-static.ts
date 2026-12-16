import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import {
  listDataFiles,
  loadHeatmapData,
  resolveSafeDataFilePath,
  type HeatmapDataset,
} from './heatmap.js';

export interface StaticBundle {
  defaultFile: string | null;
  files: string[];
  datasets: Record<string, HeatmapDataset>;
  rawFilesBase64: Record<string, string>;
}

export interface BuildStaticOptions {
  dataDir?: string;
  publicDir?: string;
  outFile?: string;
}

export interface BuildStaticResult {
  outFile: string;
  sizeBytes: number;
  files: string[];
  defaultFile: string | null;
}

function stripEsmModuleSyntax(source: string): string {
  // Remove single-line and multi-line ESM import statements
  const withoutImports = source.replace(
    /^\s*import\s+(?:[\s\S]*?from\s+)?['"][^'"]+['"];?\s*$/gm,
    '',
  );

  // Strip leading `export` keyword from declarations
  return withoutImports
    .replace(/^\s*export\s+(async\s+function|function|const|let|var|class)\s+/gm, '$1 ')
    .trim();
}

export async function buildStaticHtml(
  options: BuildStaticOptions = {},
): Promise<BuildStaticResult> {
  const dataDir = options.dataDir ?? config.dataDir;
  const publicDir = options.publicDir ?? path.resolve(process.cwd(), 'public');
  const outFile = options.outFile ?? path.resolve(process.cwd(), 'dist', 'index.html');

  const { defaultFile, files } = await listDataFiles(dataDir);
  const datasets: Record<string, HeatmapDataset> = {};
  const rawFilesBase64: Record<string, string> = {};

  for (const file of files) {
    datasets[file] = await loadHeatmapData(file, dataDir);
    const safePath = await resolveSafeDataFilePath(file, dataDir);
    const rawBuffer = await fs.readFile(safePath);
    rawFilesBase64[file] = rawBuffer.toString('base64');
  }

  const staticBundle: StaticBundle = {
    defaultFile,
    files,
    datasets,
    rawFilesBase64,
  };

  const serializedBundle = JSON.stringify(staticBundle).replace(/</g, '\\u003c');

  const [indexHtml, stylesCss, dataEngineJs, heatmapViewJs, appJs] = await Promise.all([
    fs.readFile(path.join(publicDir, 'index.html'), 'utf8'),
    fs.readFile(path.join(publicDir, 'styles.css'), 'utf8'),
    fs.readFile(path.join(publicDir, 'js', 'data-engine.js'), 'utf8'),
    fs.readFile(path.join(publicDir, 'js', 'heatmap-view.js'), 'utf8'),
    fs.readFile(path.join(publicDir, 'js', 'app.js'), 'utf8'),
  ]);

  const combinedJs = [
    stripEsmModuleSyntax(dataEngineJs),
    stripEsmModuleSyntax(heatmapViewJs),
    stripEsmModuleSyntax(appJs),
  ]
    .join('\n\n')
    .replace(/<\/script/gi, '<\\/script');

  const stylesTag = `<style>\n${stylesCss}\n</style>`;
  const sheetJsScript =
    '<script src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"></script>';
  const bundleScript = `<script>window.__STATIC_BUNDLE__ = ${serializedBundle};</script>`;
  const appIifeScript = `<script>\n(() => {\n'use strict';\n${combinedJs}\n})();\n</script>`;

  let html = indexHtml.replace(
    /<link\s+rel="stylesheet"\s+href="\/styles\.css"\s*\/?>/i,
    () => stylesTag,
  );

  html = html.replace(
    /<script\s+src="https:\/\/unpkg\.com\/leaflet\.heat@[^"]+"\s*><\/script>/i,
    (match) => `${match}\n    ${sheetJsScript}`,
  );

  html = html.replace(
    /<script\s+type="module"\s+src="\/js\/app\.js"\s*><\/script>/i,
    () => `${bundleScript}\n    ${appIifeScript}`,
  );

  await fs.mkdir(path.dirname(outFile), { recursive: true });
  await fs.writeFile(outFile, html, 'utf8');

  const stats = await fs.stat(outFile);
  return {
    outFile,
    sizeBytes: stats.size,
    files,
    defaultFile,
  };
}

const isDirectExecution =
  process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;

if (isDirectExecution) {
  const result = await buildStaticHtml();
  const sizeKb = (result.sizeBytes / 1024).toFixed(2);
  console.log(`Static build generado: ${result.outFile} (${sizeKb} KB / ${result.sizeBytes} bytes)`);
  console.log(`Fuentes .xlsx empaquetadas (${result.files.length}): ${result.files.join(', ') || 'ninguna'}`);
  console.log(`Fuente por defecto: ${result.defaultFile ?? 'ninguna'}`);
}
