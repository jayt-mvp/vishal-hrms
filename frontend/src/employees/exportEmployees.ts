import { istDate, type ExportCell } from '@hrms/shared';
import { api } from '../lib/api.ts';
import { downloadBytes, writeXlsx } from '../shifts/xlsxWrite.ts';

interface ExportPart {
  header: string[];
  widths: number[];
  rows: ExportCell[][];
  total: number;
  nextOffset: number | null;
}

/**
 * Downloads employees as an Excel sheet (09 Dec 2026): everyone the current filters pick (all of
 * them, not just the page on screen), or with no filters every employee this login can see. The API sends the rows in parts of a few thousand; returns how many.
 */
export async function exportEmployees(filters: Record<string, string | undefined>, kind: 'filtered' | 'all'): Promise<number> {
  const rows: ExportCell[][] = [];
  let header: string[] = [];
  let widths: number[] = [];
  for (let offset: number | null = 0; offset !== null; ) {
    const part: ExportPart = await api<ExportPart>('/employees/export', { query: { ...filters, offset: String(offset) } });
    header = part.header;
    widths = part.widths;
    rows.push(...part.rows);
    offset = part.nextOffset;
  }
  const bytes = writeXlsx([{ name: 'Employees', rows: [header, ...rows], widths, headerRow: 1 }]);
  downloadBytes(bytes, `employees-${kind}-${istDate()}.xlsx`);
  return rows.length;
}
