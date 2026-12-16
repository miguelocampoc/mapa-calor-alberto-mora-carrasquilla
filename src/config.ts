export interface AppConfig {
  nomenclatorUrl: string;
  resultsBaseUrl: string;
  corporacionKey: string;
  municipioAmb: string;
  comunaLevel: number;
  codpar: string;
  partidoNombre: string;
  candidatoNombre: string;
  candidatoCodcan: string;
  concurrency: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  port: number;
  dataDir: string;
  heatmapFilePath: string;
}

export const config: AppConfig = {
  nomenclatorUrl: 'https://resultadosprec2023.registraduria.gov.co/json/nomenclator.json',
  resultsBaseUrl: 'https://resultadosprec2023.registraduria.gov.co/json/ACT/CO',
  corporacionKey: '4',
  municipioAmb: '27019',
  comunaLevel: 5,
  codpar: '288',
  partidoNombre: 'ENERGIA NUEVA',
  candidatoNombre: 'CARLOS ALBERTO MORA CARRASQUILLA',
  candidatoCodcan: '13',
  concurrency: 8,
  maxRetries: 3,
  retryBaseDelayMs: 300,
  port: Number(process.env.PORT) || 3000,
  dataDir: 'data',
  heatmapFilePath: 'data/defect-heat-map.xlsx',
};
