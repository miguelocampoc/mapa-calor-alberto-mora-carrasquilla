/**
 * Pure ESM data-engine for filtering, sorting, and aggregating heatmap rows.
 * No DOM dependencies so it can be imported directly in both browser and Vitest.
 */

export function sortComunas(comunas) {
  return [...comunas].sort((a, b) => {
    const numA = /^\d+$/.test(a) ? Number(a) : null;
    const numB = /^\d+$/.test(b) ? Number(b) : null;

    if (numA !== null && numB !== null) {
      return numA - numB;
    }
    if (numA !== null) return -1;
    if (numB !== null) return 1;
    return a.localeCompare(b, 'es');
  });
}

export function applyFilterChange(rows, currentFilters, changedField, newValue) {
  const next = {
    comuna: currentFilters?.comuna ?? '',
    puesto: currentFilters?.puesto ?? '',
    barrio: currentFilters?.barrio ?? '',
    [changedField]: newValue ?? '',
  };

  if (changedField === 'puesto') {
    if (next.puesto) {
      const match = rows.find((r) => r.puesto === next.puesto);
      if (match) {
        next.comuna = match.comuna;
        next.barrio = match.barrio;
      }
    }
    return next;
  }

  if (changedField === 'comuna') {
    const scoped = next.comuna ? rows.filter((r) => r.comuna === next.comuna) : rows;
    if (next.barrio && !scoped.some((r) => r.barrio === next.barrio)) {
      next.barrio = '';
    }
    if (
      next.puesto &&
      !scoped.some((r) => r.puesto === next.puesto && (!next.barrio || r.barrio === next.barrio))
    ) {
      next.puesto = '';
    }
    return next;
  }

  if (changedField === 'barrio') {
    const scoped = rows.filter(
      (r) =>
        (!next.comuna || r.comuna === next.comuna) &&
        (!next.barrio || r.barrio === next.barrio),
    );
    if (next.puesto && !scoped.some((r) => r.puesto === next.puesto)) {
      next.puesto = '';
    }
    return next;
  }

  return next;
}

export function getFilterOptions(rows, filters = {}) {
  const comuna = filters.comuna ?? '';
  const barrio = filters.barrio ?? '';

  const comunas = sortComunas([...new Set(rows.map((r) => r.comuna))]);

  const rowsForBarrio = comuna ? rows.filter((r) => r.comuna === comuna) : rows;
  const barrios = [...new Set(rowsForBarrio.map((r) => r.barrio))].sort((a, b) =>
    a.localeCompare(b, 'es'),
  );

  const rowsForPuesto = rowsForBarrio.filter((r) => !barrio || r.barrio === barrio);
  const puestos = [...new Set(rowsForPuesto.map((r) => r.puesto))].sort((a, b) =>
    a.localeCompare(b, 'es'),
  );

  return { comunas, puestos, barrios };
}

export function filterDataset(rows, filters = {}) {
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

export function aggregateByComuna(rows) {
  const groups = new Map();

  for (const row of rows) {
    let group = groups.get(row.comuna);
    if (!group) {
      group = {
        comuna: row.comuna,
        rows: [],
      };
      groups.set(row.comuna, group);
    }
    group.rows.push(row);
  }

  const orderedComunas = sortComunas([...groups.keys()]);

  return orderedComunas.map((comunaKey) => {
    const items = groups.get(comunaKey).rows;
    const totalVotos = items.reduce((sum, r) => sum + r.votos, 0);
    const totalPuestos = items.length;
    const barriosUnicos = new Set(items.map((r) => r.barrio)).size;

    const topRow = [...items].sort((a, b) => {
      if (b.votos !== a.votos) return b.votos - a.votos;
      return a.puesto.localeCompare(b.puesto, 'es');
    })[0];

    let lat = 0;
    let lng = 0;
    if (totalVotos > 0) {
      lat = items.reduce((sum, r) => sum + r.lat * r.votos, 0) / totalVotos;
      lng = items.reduce((sum, r) => sum + r.lng * r.votos, 0) / totalVotos;
    } else if (totalPuestos > 0) {
      lat = items.reduce((sum, r) => sum + r.lat, 0) / totalPuestos;
      lng = items.reduce((sum, r) => sum + r.lng, 0) / totalPuestos;
    }

    return {
      comuna: comunaKey,
      totalVotos,
      totalPuestos,
      barriosUnicos,
      topPuesto: topRow
        ? { puesto: topRow.puesto, votos: topRow.votos, barrio: topRow.barrio }
        : null,
      lat,
      lng,
    };
  });
}

function computeLeaderByField(rows, field) {
  if (rows.length === 0) return null;
  const totals = new Map();
  for (const row of rows) {
    const key = row[field];
    totals.set(key, (totals.get(key) ?? 0) + row.votos);
  }
  return [...totals.entries()]
    .map(([nombre, votos]) => ({ nombre, votos }))
    .sort((a, b) => {
      if (b.votos !== a.votos) return b.votos - a.votos;
      return a.nombre.localeCompare(b.nombre, 'es');
    });
}

export function computeStats(filteredRows, allRows) {
  const totalVotos = filteredRows.reduce((sum, r) => sum + r.votos, 0);
  const allTotalVotos = allRows.reduce((sum, r) => sum + r.votos, 0);
  const porcentajeDelTotal = allTotalVotos > 0 ? (totalVotos / allTotalVotos) * 100 : 0;
  const totalPuestos = filteredRows.length;
  const totalComunas = new Set(filteredRows.map((r) => r.comuna)).size;

  const topPuesto =
    filteredRows.length > 0
      ? [...filteredRows].sort((a, b) => {
          if (b.votos !== a.votos) return b.votos - a.votos;
          return a.puesto.localeCompare(b.puesto, 'es');
        })[0]
      : null;

  const comunaLeaders = computeLeaderByField(filteredRows, 'comuna');
  const comunaLider = comunaLeaders ? comunaLeaders[0] : null;

  const barrioLeaders = computeLeaderByField(filteredRows, 'barrio');
  let barrioLider = null;
  if (barrioLeaders) {
    const realBarriosWithVotes = barrioLeaders.filter(
      (b) => b.nombre !== 'Sin barrio registrado' && b.votos > 0,
    );
    barrioLider = realBarriosWithVotes[0] ?? barrioLeaders[0] ?? null;
  }

  return {
    totalVotos,
    porcentajeDelTotal,
    totalPuestos,
    totalComunas,
    topPuesto,
    comunaLider,
    barrioLider,
  };
}
