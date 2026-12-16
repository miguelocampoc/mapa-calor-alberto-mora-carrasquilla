import { createHeatmapController } from './heatmap-view.js';

const staticBundle = window.__STATIC_BUNDLE__ || null;

const tabButtons = document.querySelectorAll('.tab-btn');
const panelReport = document.getElementById('panelReport');
const panelHeatmap = document.getElementById('panelHeatmap');

const reportFuenteSelect = document.getElementById('reportFuente');
const downloadBtn = document.getElementById('downloadBtn');
const statusEl = document.getElementById('status');

const heatmapController = createHeatmapController();

function switchTab(targetTab) {
  for (const btn of tabButtons) {
    const isActive = btn.dataset.tab === targetTab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  }

  panelReport.classList.toggle('active', targetTab === 'report');
  panelHeatmap.classList.toggle('active', targetTab === 'heatmap');

  if (targetTab === 'heatmap') {
    void heatmapController.onTabShown();
  }
}

for (const btn of tabButtons) {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    if (target) {
      switchTab(target);
    }
  });
}

function decodeBase64ToBlob(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

async function loadReportSources() {
  try {
    let payload;
    if (staticBundle) {
      payload = {
        files: staticBundle.files,
        defaultFile: staticBundle.defaultFile,
      };
    } else {
      const response = await fetch('/api/data-files');
      if (!response.ok) {
        throw new Error(`Error HTTP ${response.status}`);
      }
      payload = await response.json();
    }

    const files = Array.isArray(payload.files) ? payload.files : [];
    const defaultFile = typeof payload.defaultFile === 'string' ? payload.defaultFile : '';

    reportFuenteSelect.innerHTML = '';
    if (files.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Sin archivos disponibles';
      reportFuenteSelect.appendChild(opt);
      reportFuenteSelect.disabled = true;
      downloadBtn.disabled = true;
      return;
    }

    for (const file of files) {
      const opt = document.createElement('option');
      opt.value = file;
      opt.textContent = file;
      reportFuenteSelect.appendChild(opt);
    }

    reportFuenteSelect.value = files.includes(defaultFile) ? defaultFile : files[0];
    reportFuenteSelect.disabled = false;
    downloadBtn.disabled = false;
  } catch (err) {
    reportFuenteSelect.innerHTML = '<option value="">Error cargando fuentes</option>';
    reportFuenteSelect.disabled = true;
    downloadBtn.disabled = true;
    statusEl.textContent =
      err instanceof Error ? err.message : 'No se pudieron cargar las fuentes.';
  }
}

downloadBtn.addEventListener('click', async () => {
  const selectedFile = reportFuenteSelect.value;
  if (!selectedFile) {
    statusEl.textContent = 'Selecciona una fuente válida para descargar.';
    return;
  }

  downloadBtn.disabled = true;
  statusEl.textContent = `Descargando ${selectedFile}...`;

  try {
    let blob;
    if (staticBundle) {
      const base64 = staticBundle.rawFilesBase64?.[selectedFile];
      if (!base64) {
        throw new Error(`No se encontró el archivo embebido: ${selectedFile}`);
      }
      blob = decodeBase64ToBlob(base64);
    } else {
      const response = await fetch(
        `/api/data-files/download?file=${encodeURIComponent(selectedFile)}`,
      );
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error || `Error HTTP ${response.status}`);
      }
      blob = await response.blob();
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = selectedFile;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    statusEl.textContent = 'Reporte descargado.';
  } catch (err) {
    statusEl.textContent =
      err instanceof Error ? err.message : 'No se pudo descargar el reporte.';
  } finally {
    downloadBtn.disabled = false;
  }
});

void loadReportSources();
