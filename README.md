# Mapa de Calor Electoral — Geovisualización y Análisis Territorial

Aplicación web full-stack y estática para la visualización geoespacial, filtrado multidimensional y exportación de datos electorales mediante mapas de calor interactivos (**Leaflet + Leaflet.heat**).

El proyecto ingesta hojas de cálculo `.xlsx` con coordenadas geográficas y conteos por puesto de votación, normaliza los datos en el backend y expone un motor analítico en el cliente capaz de operar en **dos modos**:
1. **Modo Servidor (Express + TypeScript):** API REST con lectura dinámica desde disco, filtrado y exportación `.xlsx` generada en servidor.
2. **Modo Estático Autocontenido (GitHub Pages):** Build de un único archivo `dist/index.html` con los datasets pre-procesados y archivos fuente embebidos, sin necesidad de backend.

---

## Arquitectura del Sistema

```text
┌───────────────────────────┐       ┌──────────────────────────────────┐
│   Fuentes de datos (.xlsx)│       │  GitHub Actions (static.yml)     │
│   /data/*.xlsx            │       │  npm run build:static            │
└─────────────┬─────────────┘       └────────────────┬─────────────────┘
              │                                      │
              ▼                                      ▼
┌───────────────────────────┐       ┌──────────────────────────────────┐
│  src/heatmap.ts           │       │  src/build-static.ts             │
│  - Detección de columnas  │──────▶│  - Serializa datasets y .xlsx    │
│  - Sanitización de rutas  │       │    en window.__STATIC_BUNDLE__   │
│  - Parsing ExcelJS        │       │  - Inyecta CSS + ESM -> IIFE     │
└─────────────┬─────────────┘       └────────────────┬─────────────────┘
              │                                      │
              ▼                                      ▼
┌───────────────────────────┐       ┌──────────────────────────────────┐
│  src/server.ts (Express)  │       │  dist/index.html                 │
│  - /api/data-files        │       │  - 100% portable (sin backend)   │
│  - /api/heatmap/data      │       │  - Exportación vía SheetJS CDN   │
│  - /api/heatmap/export    │       └────────────────┬─────────────────┘
└─────────────┬─────────────┘                        │
              └──────────────────┬───────────────────┘
                                 ▼
              ┌──────────────────────────────────────┐
              │  Frontend (Vanilla ESM + Leaflet)    │
              │  - public/js/data-engine.js (puro)   │
              │  - public/js/heatmap-view.js         │
              │  - public/js/app.js                  │
              └──────────────────────────────────────┘
```

---

## Stack Tecnológico

| Capa | Tecnología | Propósito |
| :--- | :--- | :--- |
| **Runtime & Lenguaje** | Node.js 20+, TypeScript 5.8 (`strict`, `noUncheckedIndexedAccess`) | Tipado estricto en backend, build estático y suite de pruebas. |
| **Servidor HTTP** | Express 5 (`express`) | Servicio de estáticos y endpoints REST para datasets y exportaciones. |
| **Procesamiento XLSX** | ExcelJS (`exceljs`) | Lectura tolerante a fórmulas/richText y generación de archivos `.xlsx` en servidor. |
| **Visualización Geoespacial** | Leaflet 1.9.4 + `leaflet.heat` 0.2.0 + OpenStreetMap | Renderizado de mapa base, capa de densidad térmica y marcadores interactivos. |
| **Frontend** | HTML5, CSS3, JavaScript (ESM nativo sin bundler) | Cero overhead de build en desarrollo; empaquetado a IIFE para producción estática. |
| **Exportación Estática** | SheetJS (`xlsx` 0.18.5 vía CDN) | Generación de descargas `.xlsx` directamente en el navegador en modo estático. |
| **Testing & Tooling** | Vitest 3, `tsx`, GitHub Actions | Pruebas unitarias/integración y despliegue continuo a GitHub Pages. |

---

## Decisiones Técnicas Destacadas

### 1. Motor Analítico Desacoplado (`public/js/data-engine.js`)
Toda la lógica de transformación, filtrado y agregación reside en un módulo ESM puro **sin dependencias del DOM** (acompañado de declaraciones `data-engine.d.ts`). Esto permite reutilizar exactamente el mismo código en el navegador y en las pruebas unitarias con Vitest:
- **Filtrado en cascada (`applyFilterChange`):** Mantiene la consistencia entre `comuna`, `barrio` y `puesto`. Al seleccionar un puesto específico, autocompleta su comuna y barrio; al cambiar de comuna, invalida selecciones hijas incompatibles.
- **Centroides ponderados por votos (`aggregateByComuna`):** Cuando no hay filtros activos, agrupa los puestos por comuna calculando la ubicación del marcador mediante un centroide ponderado:
  $$\text{lat}_c = \frac{\sum (lat_i \cdot votos_i)}{\sum votos_i}, \quad \text{lng}_c = \frac{\sum (lng_i \cdot votos_i)}{\sum votos_i}$$
  (con fallback a promedio simple si el total de votos es `0`).
- **Ordenamiento híbrido (`sortComunas`):** Ordena comunas numéricas de forma natural (`1, 2, ..., 10`) antes que las alfanuméricas/corregimientos con ordenamiento local (`es`).

### 2. Visualización Adaptativa (`public/js/heatmap-view.js`)
- **Capa térmica (`L.heatLayer`):** Ponderada por la cantidad de votos de cada puesto (`[lat, lng, votos]`), normalizada contra el máximo del subconjunto filtrado (`max: maxVotes`) y con gradiente de 5 paradas (`#2563eb` → `#ef4444`).
- **Capa de marcadores según nivel de detalle:**
  - *Vista general (sin filtros):* Renderiza badges por comuna (`L.divIcon`) con total de votos y puesto líder; hacer clic en una comuna ejecuta *drill-down* automático filtrando hacia ella.
  - *Vista filtrada:* Renderiza `L.circleMarker` proporcionales al volumen de votos y codificados por umbral relativo (`> 65%`, `> 30%`, `<= 30%`, `0` votos), con popup de detalle y ajuste automático de viewport (`fitBounds`).

### 3. Ingesta Robusta y Seguridad en Sistema de Archivos (`src/heatmap.ts`)
- **Normalización de encabezados (`HEADER_ALIASES`):** Mapeo tolerante a tildes, mayúsculas y signos mediante normalización Unicode `NFD` (`Puesto de votación` → `puesto`, `Barrio / Corregimiento` → `barrio`, etc.).
- **Extracción de celdas (`extractCellValue`):** Soporta valores primitivos, objetos `richText` y celdas con fórmulas (leyendo `cell.value.result`), además de coordenadas con separador decimal por coma (`"7,0650"` → `7.065`) y descarte automático de filas resumen (`Comuna === "Total"`).
- **Prevención de Path Traversal (`resolveSafeDataFilePath`):** Valida estrictamente los nombres de archivo recibidos por query string rechazando rutas relativas (`..`, `/`, `\`), archivos temporales de Excel (`~$*`), extensiones distintas a `.xlsx` y verificando que `path.dirname(resolvedPath) === resolvedDir` antes de acceder al disco.

### 4. Build Estático Autocontenido (`src/build-static.ts`)
Para desplegar en GitHub Pages sin depender de un servidor Node.js ni introducir un bundler pesado (Webpack/Vite):
1. Escanea `data/*.xlsx`, parsea cada archivo en `HeatmapDataset` y codifica el binario original en Base64.
2. Inyecta el objeto serializado en `window.__STATIC_BUNDLE__` (escapando `<` como `\u003c` para evitar rupturas de tag `<script>`).
3. Inlina `styles.css`, remueve sintaxis `import`/`export` de los módulos ESM del cliente y los encapsula en un IIFE bajo `'use strict'`, generando un `dist/index.html` único y autocontenido.

---

## Estructura del Proyecto

```text
├── .github/workflows/
│   └── static.yml            # Pipeline CI/CD para build y deploy en GitHub Pages
├── data/
│   └── *.xlsx                # Fuentes de datos georreferenciadas (suffix *default.xlsx)
├── public/
│   ├── index.html            # Shell UI (tabs, filtros, KPIs, contenedor Leaflet)
│   ├── styles.css            # Estilos responsivos
│   └── js/
│       ├── app.js            # Orquestación de pestañas y descarga de reportes
│       ├── data-engine.js    # Motor puro de filtrado, KPIs y agregación
│       ├── data-engine.d.ts  # Declaraciones TypeScript para pruebas
│       └── heatmap-view.js   # Controlador de mapa Leaflet, capa térmica y eventos
├── src/
│   ├── build-static.ts       # Generador del bundle estático dist/index.html
│   ├── config.ts             # Configuración centralizada (puerto, rutas, parámetros)
│   ├── exporter.ts           # Generación de reportes .xlsx con auto-ajuste de columnas
│   ├── heatmap.ts            # Parsing ExcelJS, validación de rutas y filtrado en servidor
│   ├── scraper.ts            # Cliente HTTP concurrente (módulo auxiliar de ingesta externa)
│   └── server.ts             # Aplicación Express y endpoints REST
├── tests/
│   ├── build-static.test.ts  # Validación del HTML autocontenido y compilación del IIFE
│   ├── heatmap.test.ts       # Tests de parsing, path traversal, API y data-engine
│   └── report.test.ts        # Tests de normalización, ranking y endpoints de reporte
├── package.json
└── tsconfig.json
```

---

## Endpoints de la API (Modo Servidor)

| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `GET` | `/api/data-files` | Lista los `.xlsx` disponibles en `data/` e identifica el archivo por defecto. |
| `GET` | `/api/data-files/download?file=<nombre>` | Descarga el `.xlsx` original validando la ruta de forma segura. |
| `GET` | `/api/heatmap/data?file=<nombre>` | Retorna el JSON normalizado (`fileName`, `totalVotos`, `totalPuestos`, `rows`). |
| `GET` | `/api/heatmap/export?file=...&comuna=...&puesto=...&barrio=...` | Genera y descarga un `.xlsx` filtrado según los parámetros activos. |
| `GET` | `/api/report/xlsx` | *(Módulo auxiliar)* Obtiene y exporta el reporte consolidado desde la fuente externa configurada en `src/config.ts`. |

---

## Formato Esperado de los Datos (`.xlsx`)

El parser detecta automáticamente las columnas por su encabezado en la fila 1 (insensible a tildes y mayúsculas):

| Columna | Alias soportados | Tipo / Notas |
| :--- | :--- | :--- |
| `Rank` | `rank` | Entero no negativo |
| `Comuna` | `comuna` | Texto (elimina prefijo `COMUNA ` automáticamente) |
| `Puesto de votación` | `puesto de votacion` | Texto (soporta `richText`) |
| `Votos` | `votos` | Entero no negativo (soporta fórmulas evaluadas) |
| `Barrio / Corregimiento` | `barrio corregimiento`, `barrio` | Texto (fallback: `Sin barrio registrado`) |
| `Dirección` | `direccion` | Texto |
| `Latitud` | `latitud` | Decimal (punto o coma) |
| `Longitud` | `longitud` | Decimal (punto o coma) |

> **Convención de fuente por defecto:** Si existen múltiples `.xlsx` en `data/`, se selecciona automáticamente aquel cuyo nombre termine en `default.xlsx` (p. ej. `mapa-de-calor-preconteo-default.xlsx`) o, en su defecto, el primero en orden alfabético.

---

## Instalación y Uso

### Requisitos
- Node.js >= 20
- npm

### Comandos Disponibles

```bash
# Instalar dependencias
npm install

# Desarrollo con recarga automática (http://localhost:3000)
npm run dev

# Iniciar servidor en modo normal
npm start

# Verificación estricta de tipos TypeScript
npm run typecheck

# Ejecutar suite de pruebas (Vitest)
npm test

# Generar build estático autocontenido en dist/index.html
npm run build:static
```

Las variables de entorno soportadas incluyen `PORT` (por defecto `3000`).

---

## Despliegue (CI/CD)

El repositorio incluye el flujo [.github/workflows/static.yml](.github/workflows/static.yml) que, ante cada `push` a `master` (ignorando cambios en `README.md`), instala dependencias con `npm ci`, ejecuta `npm run build:static` y publica el directorio `./dist` en **GitHub Pages**.
