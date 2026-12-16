import {
  aggregateByComuna,
  applyFilterChange,
  computeStats,
  filterDataset,
  getFilterOptions,
} from './data-engine.js';

const DEFAULT_CENTER = [7.0653, -73.8547];
const DEFAULT_ZOOM = 13;

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatComunaLabel(comuna) {
  return /^\d+$/.test(comuna) ? `Comuna ${comuna}` : comuna;
}

export function createHeatmapController() {
  const staticBundle = window.__STATIC_BUNDLE__ || null;
  const selectFuente = document.getElementById('filterFuente');
  const selectComuna = document.getElementById('filterComuna');
  const selectPuesto = document.getElementById('filterPuesto');
  const selectBarrio = document.getElementById('filterBarrio');
  const clearBtn = document.getElementById('clearFiltersBtn');
  const exportBtn = document.getElementById('exportFilteredBtn');
  const alertEl = document.getElementById('heatmapAlert');

  const kpiVotos = document.getElementById('kpiVotos');
  const kpiPorcentaje = document.getElementById('kpiPorcentaje');
  const kpiPuestos = document.getElementById('kpiPuestos');
  const kpiTopPuesto = document.getElementById('kpiTopPuesto');
  const kpiComunaLiderCard = document.getElementById('kpiComunaLiderCard');
  const kpiComunaLider = document.getElementById('kpiComunaLider');
  const kpiBarrioLiderCard = document.getElementById('kpiBarrioLiderCard');
  const kpiBarrioLider = document.getElementById('kpiBarrioLider');

  let currentFile = '';
  let allRows = [];
  let filters = { comuna: '', puesto: '', barrio: '' };
  let barrioFilteredByUser = false;
  let isLoaded = false;
  let isLoading = false;

  let map = null;
  let heatLayer = null;
  let markersLayer = null;

  function showAlert(message, isError = false) {
    if (!message) {
      alertEl.hidden = true;
      alertEl.textContent = '';
      alertEl.classList.remove('error');
      return;
    }
    alertEl.hidden = false;
    alertEl.textContent = message;
    alertEl.classList.toggle('error', isError);
  }

  function ensureMap() {
    if (map) return;
    const L = window.L;
    map = L.map('heatmapCanvas').setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);
    markersLayer = L.layerGroup().addTo(map);
  }

  function populateSelect(selectEl, options, defaultLabel, selectedValue, labelFormatter) {
    selectEl.innerHTML = '';
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = defaultLabel;
    selectEl.appendChild(defaultOpt);

    for (const opt of options) {
      const el = document.createElement('option');
      el.value = opt;
      el.textContent = labelFormatter ? labelFormatter(opt) : opt;
      selectEl.appendChild(el);
    }

    selectEl.value = options.includes(selectedValue) ? selectedValue : '';
  }

  function renderFilterControls() {
    const options = getFilterOptions(allRows, filters);
    populateSelect(
      selectComuna,
      options.comunas,
      'Todas las comunas',
      filters.comuna,
      formatComunaLabel,
    );
    populateSelect(selectPuesto, options.puestos, 'Todos los puestos', filters.puesto);
    populateSelect(selectBarrio, options.barrios, 'Todos los barrios', filters.barrio);
  }

  function renderKpis(filteredRows) {
    const stats = computeStats(filteredRows, allRows);
    kpiVotos.textContent = stats.totalVotos.toLocaleString('es-CO');
    kpiPorcentaje.textContent = `${stats.porcentajeDelTotal.toFixed(1)}%`;
    kpiPuestos.textContent = stats.totalPuestos.toLocaleString('es-CO');
    kpiTopPuesto.textContent = stats.topPuesto
      ? `${stats.topPuesto.puesto} (${stats.topPuesto.votos.toLocaleString('es-CO')})`
      : '—';

    const showComunaLider = filters.comuna === '';
    kpiComunaLiderCard.hidden = !showComunaLider;
    kpiComunaLider.textContent = stats.comunaLider
      ? `${formatComunaLabel(stats.comunaLider.nombre)} (${stats.comunaLider.votos.toLocaleString('es-CO')})`
      : '—';

    const showBarrioLider = !barrioFilteredByUser;
    kpiBarrioLiderCard.hidden = !showBarrioLider;
    kpiBarrioLider.textContent = stats.barrioLider
      ? `${stats.barrioLider.nombre} (${stats.barrioLider.votos.toLocaleString('es-CO')})`
      : '—';
  }

  function renderMap(filteredRows) {
    ensureMap();
    const L = window.L;

    if (heatLayer) {
      map.removeLayer(heatLayer);
      heatLayer = null;
    }
    markersLayer.clearLayers();

    if (filteredRows.length === 0) {
      return;
    }

    const hasActiveFilter = Boolean(filters.comuna || filters.puesto || filters.barrio);
    const maxVotes = Math.max(1, ...filteredRows.map((r) => r.votos));

    const heatPoints = filteredRows
      .filter((r) => r.votos > 0)
      .map((r) => [r.lat, r.lng, r.votos]);

    if (heatPoints.length > 0 && typeof L.heatLayer === 'function') {
      heatLayer = L.heatLayer(heatPoints, {
        radius: hasActiveFilter ? 34 : 28,
        blur: 22,
        maxZoom: 16,
        max: maxVotes,
        gradient: {
          0.2: '#2563eb',
          0.45: '#06b6d4',
          0.65: '#22c55e',
          0.85: '#f59e0b',
          1.0: '#ef4444',
        },
      }).addTo(map);
    }

    const boundsCoords = [];

    if (!hasActiveFilter) {
      const comunas = aggregateByComuna(filteredRows);
      for (const item of comunas) {
        boundsCoords.push([item.lat, item.lng]);
        const icon = L.divIcon({
          className: 'comuna-badge-icon',
          html: `<div class="comuna-badge"><span>${escapeHtml(
            formatComunaLabel(item.comuna),
          )}</span><strong>${item.totalVotos} votos</strong></div>`,
          iconSize: [0, 0],
        });

        const marker = L.marker([item.lat, item.lng], { icon });
        const topText = item.topPuesto
          ? `${escapeHtml(item.topPuesto.puesto)} (${item.topPuesto.votos})`
          : 'N/A';

        marker.bindPopup(
          `<strong>${escapeHtml(formatComunaLabel(item.comuna))}</strong><br/>` +
            `Total votos: <strong>${item.totalVotos}</strong><br/>` +
            `Puestos: ${item.totalPuestos}<br/>` +
            `Puesto líder: ${topText}`,
        );

        marker.on('click', () => {
          filters = applyFilterChange(allRows, filters, 'comuna', item.comuna);
          if (!filters.barrio) {
            barrioFilteredByUser = false;
          }
          renderAll();
        });

        marker.addTo(markersLayer);
      }
    } else {
      for (const row of filteredRows) {
        boundsCoords.push([row.lat, row.lng]);
        const isZero = row.votos === 0;
        const ratio = row.votos / maxVotes;
        const radius = isZero ? 6 : Math.round(7 + ratio * 13);
        const color = isZero ? '#9ca3af' : ratio > 0.65 ? '#dc2626' : ratio > 0.3 ? '#d97706' : '#0284c7';

        const marker = L.circleMarker([row.lat, row.lng], {
          radius,
          color: '#ffffff',
          weight: 1.5,
          fillColor: color,
          fillOpacity: isZero ? 0.65 : 0.88,
        });

        marker.bindPopup(
          `<strong>${escapeHtml(row.puesto)}</strong><br/>` +
            `Comuna: ${escapeHtml(formatComunaLabel(row.comuna))}<br/>` +
            `Barrio / Corregimiento: ${escapeHtml(row.barrio)}<br/>` +
            `Dirección: ${escapeHtml(row.direccion || 'No registrada')}<br/>` +
            `Votos: <strong>${row.votos}</strong> | Rank: #${row.rank}`,
        );

        marker.addTo(markersLayer);
      }
    }

    if (boundsCoords.length > 0) {
      map.fitBounds(L.latLngBounds(boundsCoords), { padding: [40, 40], maxZoom: 16 });
    }
  }

  function renderAll() {
    renderFilterControls();
    const filtered = filterDataset(allRows, filters);
    renderKpis(filtered);
    renderMap(filtered);
  }

  function handleFilterInput(field, value) {
    filters = applyFilterChange(allRows, filters, field, value);
    if (field === 'barrio') {
      barrioFilteredByUser = Boolean(value);
    } else if (field === 'puesto') {
      barrioFilteredByUser = false;
    } else if (field === 'comuna' && !filters.barrio) {
      barrioFilteredByUser = false;
    }
    renderAll();
  }

  async function loadHeatmapDataset(fileName) {
    isLoading = true;
    showAlert('Cargando datos del mapa de calor...');

    try {
      let payload;
      if (staticBundle) {
        const key = fileName || staticBundle.defaultFile;
        payload = key ? staticBundle.datasets?.[key] : null;
        if (!payload) {
          throw new Error(`No se encontró el dataset embebido: ${key || '(vacío)'}`);
        }
      } else {
        const query = fileName ? `?file=${encodeURIComponent(fileName)}` : '';
        const response = await fetch(`/api/heatmap/data${query}`);
        payload = await response.json();

        if (!response.ok) {
          throw new Error(payload?.error || `Error HTTP ${response.status}`);
        }
      }

      currentFile = payload.fileName || fileName || '';
      allRows = Array.isArray(payload.rows) ? payload.rows : [];
      filters = { comuna: '', puesto: '', barrio: '' };
      barrioFilteredByUser = false;
      isLoaded = true;
      showAlert('');
      renderAll();
      setTimeout(() => {
        map?.invalidateSize();
      }, 60);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'No se pudo cargar el archivo de mapa de calor.';
      showAlert(message, true);
    } finally {
      isLoading = false;
    }
  }

  async function loadDataSourcesAndInitialDataset() {
    isLoading = true;
    showAlert('Cargando fuentes de datos...');

    try {
      let payload;
      if (staticBundle) {
        payload = {
          files: staticBundle.files,
          defaultFile: staticBundle.defaultFile,
        };
      } else {
        const response = await fetch('/api/data-files');
        payload = await response.json();
        if (!response.ok) {
          throw new Error(payload?.error || `Error HTTP ${response.status}`);
        }
      }

      const files = Array.isArray(payload.files) ? payload.files : [];
      const defaultFile = typeof payload.defaultFile === 'string' ? payload.defaultFile : '';

      selectFuente.innerHTML = '';
      if (files.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'Sin archivos .xlsx';
        selectFuente.appendChild(opt);
        selectFuente.disabled = true;
        exportBtn.disabled = true;
        showAlert('No se encontraron archivos .xlsx en la carpeta data/.', true);
        return;
      }

      for (const file of files) {
        const opt = document.createElement('option');
        opt.value = file;
        opt.textContent = file;
        selectFuente.appendChild(opt);
      }

      const selected = files.includes(defaultFile) ? defaultFile : files[0];
      selectFuente.value = selected;
      selectFuente.disabled = false;
      exportBtn.disabled = false;

      await loadHeatmapDataset(selected);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'No se pudieron cargar las fuentes de datos.';
      showAlert(message, true);
    } finally {
      isLoading = false;
    }
  }

  selectFuente.addEventListener('change', (e) => {
    const selected = e.target.value;
    if (selected) {
      void loadHeatmapDataset(selected);
    }
  });

  selectComuna.addEventListener('change', (e) => handleFilterInput('comuna', e.target.value));
  selectPuesto.addEventListener('change', (e) => handleFilterInput('puesto', e.target.value));
  selectBarrio.addEventListener('change', (e) => handleFilterInput('barrio', e.target.value));

  clearBtn.addEventListener('click', () => {
    filters = { comuna: '', puesto: '', barrio: '' };
    barrioFilteredByUser = false;
    renderAll();
  });

  exportBtn.addEventListener('click', async () => {
    if (!currentFile) return;
    exportBtn.disabled = true;
    try {
      const baseName = currentFile.replace(/\.xlsx$/i, '');
      if (staticBundle) {
        const XLSX = window.XLSX;
        if (!XLSX) {
          throw new Error('No se pudo cargar la librería XLSX para exportar.');
        }
        const filtered = filterDataset(allRows, filters);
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
        const aoa = [
          headers,
          ...filtered.map((row) => [
            row.rank,
            row.comuna,
            row.puesto,
            row.votos,
            row.barrio,
            row.direccion,
            row.lat,
            row.lng,
          ]),
        ];
        const worksheet = XLSX.utils.aoa_to_sheet(aoa);
        worksheet['!cols'] = headers.map((header, idx) => {
          const maxLen = aoa.reduce((max, row) => {
            const len = String(row[idx] ?? '').length;
            return len > max ? len : max;
          }, header.length);
          return { wch: Math.min(Math.max(maxLen + 3, 10), 48) };
        });
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'Mapa de Calor');
        XLSX.writeFile(workbook, `${baseName}-filtrado.xlsx`);
        return;
      }

      const params = new URLSearchParams();
      params.set('file', currentFile);
      if (filters.comuna) params.set('comuna', filters.comuna);
      if (filters.puesto) params.set('puesto', filters.puesto);
      if (filters.barrio) params.set('barrio', filters.barrio);

      const response = await fetch(`/api/heatmap/export?${params.toString()}`);
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error || `Error HTTP ${response.status}`);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${baseName}-filtrado.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'No se pudo exportar el archivo filtrado.';
      showAlert(message, true);
    } finally {
      exportBtn.disabled = false;
    }
  });

  window.addEventListener('resize', () => {
    if (map) {
      map.invalidateSize();
    }
  });

  async function onTabShown() {
    ensureMap();
    setTimeout(() => {
      map?.invalidateSize();
    }, 50);

    if (isLoaded || isLoading) return;
    await loadDataSourcesAndInitialDataset();
  }

  return { onTabShown };
}
