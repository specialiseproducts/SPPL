/**
 * Parser for biometric monthly attendance .xls/.xlsx exports.
 * Block layout (Sheet1):
 *   Empcode | <code> | Name | <name> | …
 *   day numbers 1..N
 *   weekday labels
 *   IN / OUT / WORK / Break / OT / Status rows
 */

import * as XLSX from 'xlsx';

export type ParsedAttendanceDay = {
  day: number;
  inTime: string | null;
  outTime: string | null;
  workDuration: string | null;
  breakDuration: string | null;
  otDuration: string | null;
  sourceStatus: string;
};

export type ParsedAttendanceEmployee = {
  biometricCode: string;
  employeeName: string;
  days: ParsedAttendanceDay[];
};

export type ParsedAttendanceWorkbook = {
  reportMonthLabel: string;
  year: number | null;
  month: number | null;
  employees: ParsedAttendanceEmployee[];
  sheetName: string;
};

const MONTH_NAME_TO_NUM: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function cellStr(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Empcodes may come through as numbers (1 → "1"); preserve as int string.
    return String(Math.trunc(value));
  }
  return String(value).trim();
}

function normalizeTimeCell(value: unknown): string | null {
  const raw = cellStr(value);
  if (!raw || raw === '--:--' || raw === '-') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!match) return raw || null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizePunchTime(value: unknown): string | null {
  const raw = cellStr(value);
  if (!raw || raw === '--:--' || raw === '-') return null;
  return normalizeTimeCell(raw);
}

function parseReportMonth(label: string): { year: number | null; month: number | null } {
  const text = String(label || '').trim();
  // August-2026 / Aug-2026 / August 2026
  const m1 = /^([A-Za-z]+)\s*[-/ ]\s*(\d{4})$/.exec(text);
  if (m1) {
    const monthName = m1[1].toLowerCase();
    const month =
      MONTH_NAME_TO_NUM[monthName] ||
      MONTH_NAME_TO_NUM[Object.keys(MONTH_NAME_TO_NUM).find((k) => k.startsWith(monthName.slice(0, 3))) || ''];
    const year = Number(m1[2]);
    return {
      year: Number.isFinite(year) ? year : null,
      month: month || null,
    };
  }
  const m2 = /^(\d{4})-(\d{1,2})$/.exec(text);
  if (m2) {
    return { year: Number(m2[1]), month: Number(m2[2]) };
  }
  return { year: null, month: null };
}

function findReportMonthLabel(rows: unknown[][]): string {
  for (let i = 0; i < Math.min(rows.length, 40); i += 1) {
    const row = rows[i] || [];
    for (let c = 0; c < row.length; c += 1) {
      if (cellStr(row[c]).toLowerCase() === 'report month') {
        for (let k = c + 1; k < Math.min(row.length, c + 6); k += 1) {
          const v = cellStr(row[k]);
          if (v) return v;
        }
      }
    }
  }
  return '';
}

function padEmpcode(raw: string): string {
  const t = String(raw || '').trim();
  if (!t) return '';
  if (/^\d+$/.test(t) && t.length < 4) return t.padStart(4, '0');
  return t;
}

/**
 * Parse first data sheet of attendance workbook (Sheet2 often duplicates/scratch).
 */
export function parsePayrollAttendanceWorkbook(buffer: ArrayBuffer): ParsedAttendanceWorkbook {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false, raw: true });
  const sheetName =
    wb.SheetNames.find((n) => /^sheet1$/i.test(n)) || wb.SheetNames[0] || '';
  if (!sheetName) {
    throw new Error('The Excel file has no worksheets');
  }
  const sheet = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: null,
    raw: true,
  }) as unknown[][];

  const reportMonthLabel = findReportMonthLabel(rows);
  const { year, month } = parseReportMonth(reportMonthLabel);
  const employees: ParsedAttendanceEmployee[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i] || [];
    if (cellStr(row[0]).toLowerCase() !== 'empcode') continue;

    const biometricCode = padEmpcode(cellStr(row[2]));
    let employeeName = '';
    for (let c = 0; c < row.length; c += 1) {
      if (cellStr(row[c]).toLowerCase() === 'name') {
        employeeName = cellStr(row[c + 2] ?? row[c + 1]);
        break;
      }
    }

    const dayHeader = rows[i + 1] || [];
    const inRow = rows[i + 3] || [];
    const outRow = rows[i + 4] || [];
    const workRow = rows[i + 5] || [];
    const breakRow = rows[i + 6] || [];
    const otRow = rows[i + 7] || [];
    const statusRow = rows[i + 8] || [];

    if (cellStr(inRow[0]).toUpperCase() !== 'IN') {
      throw new Error(
        `Unexpected attendance layout near Empcode ${biometricCode || '(unknown)'} — expected IN row`,
      );
    }

    const days: ParsedAttendanceDay[] = [];
    for (let c = 1; c < dayHeader.length; c += 1) {
      const dayNum = Number(cellStr(dayHeader[c]));
      if (!Number.isFinite(dayNum) || dayNum < 1 || dayNum > 31) continue;
      days.push({
        day: dayNum,
        inTime: normalizePunchTime(inRow[c]),
        outTime: normalizePunchTime(outRow[c]),
        workDuration: normalizeTimeCell(workRow[c]),
        breakDuration: normalizeTimeCell(breakRow[c]),
        otDuration: normalizeTimeCell(otRow[c]),
        sourceStatus: cellStr(statusRow[c]).toUpperCase(),
      });
    }

    if (!biometricCode) {
      throw new Error(`Missing Empcode for employee "${employeeName || 'unknown'}"`);
    }

    employees.push({ biometricCode, employeeName, days });
  }

  if (!employees.length) {
    throw new Error('No Empcode attendance blocks found. Upload the biometric monthly attendance Excel.');
  }

  return {
    reportMonthLabel,
    year,
    month,
    employees,
    sheetName,
  };
}

export async function parsePayrollAttendanceFile(file: File): Promise<ParsedAttendanceWorkbook> {
  const buffer = await file.arrayBuffer();
  return parsePayrollAttendanceWorkbook(buffer);
}
