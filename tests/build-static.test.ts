import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStaticHtml } from '../src/build-static.js';

describe('Static Build (build:static)', () => {
  let tempOutDir = '';

  beforeAll(async () => {
    tempOutDir = await fs.mkdtemp(path.join(os.tmpdir(), 'build-static-test-'));
  });

  afterAll(async () => {
    if (tempOutDir) {
      await fs.rm(tempOutDir, { recursive: true, force: true });
    }
  });

  it('genera un HTML autocontenido sin type="module" ni link local y con JS compilable', async () => {
    const outFile = path.join(tempOutDir, 'dist', 'index.html');
    const result = await buildStaticHtml({ outFile });

    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(result.files.length).toBeGreaterThan(0);
    expect(result.defaultFile).toBeTruthy();

    const html = await fs.readFile(outFile, 'utf8');

    expect(html).not.toMatch(/type=["']module["']/i);
    expect(html).not.toMatch(/<link[^>]+href=["']\/styles\.css["']/i);
    expect(html).toContain('window.__STATIC_BUNDLE__ = ');
    expect(html).toContain('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    expect(html).toContain('<style>');

    // Extract the final classic IIFE <script> block and validate syntax with new Function
    const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(scriptMatches.length).toBeGreaterThanOrEqual(2);

    const bundleScript = scriptMatches[scriptMatches.length - 2]?.[1] ?? '';
    const appIifeScript = scriptMatches[scriptMatches.length - 1]?.[1] ?? '';

    expect(bundleScript).toContain('window.__STATIC_BUNDLE__');
    expect(appIifeScript).toContain("'use strict'");
    expect(() => new Function(bundleScript)).not.toThrow();
    expect(() => new Function(appIifeScript)).not.toThrow();
  });
});
