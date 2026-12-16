import ExcelJS from 'exceljs';
import type { ReportRow } from './scraper.js';

export const REPORT_HEADERS = ['Rank', 'Comuna', 'Puesto de votación', 'Votos'] as const;

export async function buildReportXlsxBuffer(rows: readonly ReportRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Reporte');

  const headerRow = worksheet.addRow([...REPORT_HEADERS]);
  headerRow.font = { bold: true };

  for (const row of rows) {
    worksheet.addRow([
      Number(row.rank),
      row.comuna,
      row.puesto,
      Number(row.votos),
    ]);
  }

  worksheet.columns.forEach((column, index) => {
    const headerLength = REPORT_HEADERS[index]?.length ?? 10;
    let maxLength = headerLength;

    column.eachCell?.({ includeEmpty: false }, (cell) => {
      const value = cell.value;
      const textLength = value === null || value === undefined ? 0 : String(value).length;
      if (textLength > maxLength) {
        maxLength = textLength;
      }
    });

    column.width = maxLength + 3;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
