import { jsPDF } from 'jspdf';
import type { ExpenseRecord } from '../types/expenses';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * PDF table columns (presentation only).
 * Currency and Fuel Type intentionally omitted from the PDF — fields remain in data/APIs.
 */
const EXPORT_COLUMNS = [
  'Sr. #',
  'Date',
  'Expense Head',
  'Sub Category',
  'City',
  'Purpose',
  'From',
  'To',
  'Return',
  'Kilometers (km)',
  'Stay Date (From)',
  'Stay Date (To)',
  'Service Provider',
  'Bill Number',
  'Company GSTIN',
  'Supporting Document',
  'Amount',
] as const;

const COL_COUNT = EXPORT_COLUMNS.length;
const AMOUNT_COL_INDEX = COL_COUNT - 1;
const LOGO_PATH = '/sppl-expense-logo.png';
const NOTO_SANS_PATH = '/fonts/NotoSans-Regular.ttf';

/**
 * Column proportions after removing Currency / Fuel Type.
 * Extra width redistributed to Expense Head, Sub Category, and Bill Number.
 */
const COL_WEIGHTS = [
  0.026, // Sr. #
  0.048, // Date
  0.085, // Expense Head (widened)
  0.09, // Sub Category (widened)
  0.05, // City
  0.1, // Purpose
  0.036, // From
  0.036, // To
  0.034, // Return
  0.044, // Kilometers
  0.046, // Stay From
  0.046, // Stay To
  0.068, // Service Provider
  0.093, // Bill Number (widened)
  0.048, // Company GSTIN
  0.05, // Supporting Document
  0.054, // Amount
];

export type ExpenseExportContext = {
  employeeName: string;
  monthLabel: string;
  yearLabel: string;
};

export type ExpenseTravelAllowanceSummary = {
  recordCount: number;
  totalAmount: number;
};

function displayCell(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '';
  const s = String(value).trim();
  return s === '' ? '' : s;
}

function formatKm(km: number | undefined): string {
  if (km === undefined || km === null || Number.isNaN(Number(km))) return '';
  return String(km);
}

function formatDateCell(iso: string | undefined): string {
  if (!iso || String(iso).trim() === '') return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-GB');
}

function formatAmount(amount: number): string {
  return amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Domestic Amount / Total presentation: ₹ + Indian grouping (stored value unchanged). */
function formatAmountWithRupee(amount: number): string {
  return `₹ ${formatAmount(amount)}`;
}

function supportingDocumentLabel(expense: ExpenseRecord): string {
  if (expense.supportingDocument === 'Yes' || expense.supportingDocument === 'No') {
    return expense.supportingDocument;
  }
  if (expense.documents && expense.documents.length > 0) return 'Yes';
  return 'No';
}

/** Existing OutStation Travel records are Travel Allowance items, not normal expense rows. */
function isTravelAllowanceRecord(expense: ExpenseRecord): boolean {
  return String(expense.expenseHead || '').trim() === 'Travel' && expense.outStation === 'Yes';
}

/** International creates persist currency as USD / GBP / EUR (never INR). */
export function isInternationalExpenseRecord(expense: ExpenseRecord): boolean {
  const currency = String(expense.currency || '').trim();
  return currency === 'USD' || currency === 'GBP' || currency === 'EUR';
}

export function buildExpenseExportContext(
  rows: ExpenseRecord[],
  options: {
    privileged: boolean;
    selectedEmployee: string;
    selectedMonth: string;
    selectedYear: string;
    currentUserName: string;
  },
): ExpenseExportContext {
  const { privileged, selectedEmployee, selectedMonth, selectedYear, currentUserName } = options;

  let employeeName = currentUserName;
  if (privileged && selectedEmployee !== 'all') {
    employeeName = selectedEmployee;
  } else if (privileged) {
    const unique = [...new Set(rows.map((r) => r.employeeName).filter(Boolean))];
    if (unique.length === 1) employeeName = unique[0];
  }

  let monthLabel = '';
  let yearLabel = '';
  if (selectedMonth !== 'all' && selectedYear !== 'all') {
    const monthIndex = Number.parseInt(selectedMonth, 10) - 1;
    monthLabel = MONTH_NAMES[monthIndex] || selectedMonth;
    yearLabel = selectedYear;
  } else if (rows.length > 0 && rows[0].monthYear) {
    const [mm, yyyy] = String(rows[0].monthYear).split('-');
    const monthIndex = Number.parseInt(mm, 10) - 1;
    monthLabel = MONTH_NAMES[monthIndex] || mm;
    yearLabel = yyyy || String(new Date().getFullYear());
  } else {
    const now = new Date();
    monthLabel = MONTH_NAMES[now.getMonth()];
    yearLabel = String(now.getFullYear());
  }

  return { employeeName, monthLabel, yearLabel };
}

async function loadLogoDataUrl(): Promise<string | null> {
  try {
    const response = await fetch(LOGO_PATH);
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return `data:image/png;base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

let notoSansBase64Promise: Promise<string | null> | null = null;

async function loadNotoSansBase64(): Promise<string | null> {
  if (!notoSansBase64Promise) {
    notoSansBase64Promise = (async () => {
      try {
        const response = await fetch(NOTO_SANS_PATH);
        if (!response.ok) return null;
        return arrayBufferToBase64(await response.arrayBuffer());
      } catch {
        return null;
      }
    })();
  }
  return notoSansBase64Promise;
}

function registerNotoSans(doc: jsPDF, base64: string): void {
  doc.addFileToVFS('NotoSans-Regular.ttf', base64);
  doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
  // Bold glyphs fall back to the same face when Bold TTF is unavailable.
  doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'bold');
}

function currencyLabel(currency?: string): string {
  if (currency === 'USD') return 'USD';
  if (currency === 'GBP') return 'GBP';
  if (currency === 'EUR') return 'EUR';
  if (currency === 'INR') return 'INR';
  return 'INR';
}

function buildRowValues(
  expense: ExpenseRecord,
  index: number,
  opts: { withRupee: boolean },
): string[] {
  const amount = Number.isFinite(Number(expense.amount)) ? Number(expense.amount) : 0;
  const amountText = opts.withRupee
    ? formatAmountWithRupee(amount)
    : `${currencyLabel(expense.currency)} ${formatAmount(amount)}`;
  return [
    String(index + 1),
    formatDateCell(expense.date),
    displayCell(expense.expenseHead),
    displayCell(expense.subCategory),
    displayCell(expense.location),
    displayCell(expense.purpose),
    displayCell(expense.fromLocation),
    displayCell(expense.toLocation),
    displayCell(expense.returnType),
    formatKm(expense.kilometers),
    formatDateCell(expense.stayDateFrom),
    formatDateCell(expense.stayDateTo),
    displayCell(expense.serviceProvider),
    displayCell(expense.billNumber),
    displayCell(expense.companyGstIn),
    supportingDocumentLabel(expense),
    amountText,
  ];
}

/** DomesticExpense_September.pdf / InternationalExpense_September.pdf */
function buildMonthKindFileName(kind: 'Domestic' | 'International', monthLabel: string): string {
  const month = String(monthLabel || 'Month')
    .trim()
    .replace(/[^\w\-]+/g, '');
  return kind === 'Domestic'
    ? `DomesticExpense_${month || 'Month'}.pdf`
    : `InternationalExpense_${month || 'Month'}.pdf`;
}

function buildExportFileName(context: ExpenseExportContext, suffix?: string): string {
  const employee = String(context.employeeName || 'Employee')
    .trim()
    .replace(/\.xlsx$/i, '')
    .replace(/\s+/g, '-');
  const month = String(context.monthLabel || '').trim().replace(/\.xlsx$/i, '');
  const year = String(context.yearLabel || '').trim().replace(/\.xlsx$/i, '');
  const kind = String(suffix || '')
    .trim()
    .replace(/\s+/g, '-');
  return kind
    ? `SPPL-Expenses-${kind}-${employee}-${month}-${year}.pdf`
    : `SPPL-Expenses-${employee}-${month}-${year}.pdf`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function downloadPdfBlob(doc: jsPDF, fileName: string) {
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  if (anchor.download.toLowerCase().includes('.xlsx.pdf')) {
    anchor.download = anchor.download.replace(/\.xlsx\.pdf$/i, '.pdf');
  }
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export type ExpensePdfExportOptions = {
  /** Appended to legacy download filename when `fileName` is not set */
  fileNameSuffix?: string;
  /** Exact download filename (overrides suffix naming) */
  fileName?: string;
  /**
   * When true and table rows use more than one currency, Total shows per-currency
   * amounts instead of a single summed figure (no FX conversion).
   */
  currencyAwareTotal?: boolean;
  /** Prefix Amount / Total with ₹ (domestic INR exports). */
  withRupee?: boolean;
};

/**
 * Wrap at word / soft-break boundaries. Character splitting only as last resort
 * when a single token exceeds the cell width (e.g. unbroken invoice ids).
 */
function wrapCellText(
  doc: jsPDF,
  text: string,
  maxWidth: number,
  fontSize: number,
  bold: boolean,
  fontName: string,
): string[] {
  doc.setFont(fontName, bold ? 'bold' : 'normal');
  doc.setFontSize(fontSize);
  const raw = String(text ?? '');
  if (!raw) return [''];

  const avail = Math.max(8, maxWidth);
  const widthOf = (s: string) => doc.getTextWidth(s);

  // Keep whitespace tokens so spacing between words is preserved on a line.
  const tokens = raw.split(/(\s+)/).filter((t) => t.length > 0);
  const lines: string[] = [];
  let current = '';

  const flush = () => {
    if (current.length > 0) {
      lines.push(current.replace(/\s+$/u, ''));
      current = '';
    }
  };

  const appendHardWrapped = (token: string) => {
    // Prefer soft breaks at / - _ before raw character splitting.
    const softParts = token.split(/(?<=[/\-_])/u).filter((p) => p.length > 0);
    const parts = softParts.length > 1 ? softParts : [token];
    for (const part of parts) {
      if (widthOf(part) <= avail) {
        if (!current) {
          current = part;
        } else if (widthOf(current + part) <= avail) {
          current += part;
        } else {
          flush();
          current = part;
        }
        continue;
      }
      flush();
      let chunk = '';
      for (const ch of part) {
        const next = chunk + ch;
        if (!chunk || widthOf(next) <= avail) {
          chunk = next;
        } else {
          lines.push(chunk);
          chunk = ch;
        }
      }
      current = chunk;
    }
  };

  for (const token of tokens) {
    const isSpace = /^\s+$/u.test(token);
    if (isSpace) {
      if (!current) continue;
      const next = current + token;
      if (widthOf(next) <= avail) {
        current = next;
      } else {
        flush();
      }
      continue;
    }

    if (widthOf(token) <= avail) {
      const next = current ? current + token : token;
      if (!current || widthOf(next) <= avail) {
        current = next;
      } else {
        flush();
        current = token;
      }
      continue;
    }

    appendHardWrapped(token);
  }
  flush();
  return lines.length > 0 ? lines : [''];
}

/**
 * PDF export for monthly expenses.
 * Dataset / filters / domestic-international rules unchanged — presentation updates only.
 */
export async function exportExpensesToPdf(
  rows: ExpenseRecord[],
  context: ExpenseExportContext,
  travelAllowanceSummary?: ExpenseTravelAllowanceSummary,
  options?: ExpensePdfExportOptions,
): Promise<void> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 18;
  const marginTop = 14;
  const marginBottom = 16;
  const usableWidth = pageWidth - marginX * 2;
  const weightSum = COL_WEIGHTS.reduce((a, b) => a + b, 0);
  const colWidths = COL_WEIGHTS.map((w) => (w / weightSum) * usableWidth);

  const withRupee = options?.withRupee !== false && !options?.currencyAwareTotal;
  const notoBase64 = withRupee ? await loadNotoSansBase64() : null;
  const hasNoto = Boolean(notoBase64);
  if (notoBase64) {
    registerNotoSans(doc, notoBase64);
  }
  const amountFont = hasNoto ? 'NotoSans' : 'helvetica';
  const bodyFont = 'helvetica';

  const tableRows = rows.filter((expense) => !isTravelAllowanceRecord(expense));
  let totalAmount = 0;
  const totalsByCurrency = new Map<string, number>();
  const bodyRows = tableRows.map((expense, index) => {
    const amount = Number.isFinite(Number(expense.amount)) ? Number(expense.amount) : 0;
    totalAmount += amount;
    const label = currencyLabel(expense.currency);
    totalsByCurrency.set(label, (totalsByCurrency.get(label) || 0) + amount);
    return buildRowValues(expense, index, { withRupee });
  });

  const travelAllowanceTotal = Number(travelAllowanceSummary?.totalAmount || 0);
  const finalTotal =
    totalAmount + (Number.isFinite(travelAllowanceTotal) ? travelAllowanceTotal : 0);
  const title = `SPPL : Expenses by ${context.employeeName} in ${context.monthLabel} ${context.yearLabel}`;
  const logoDataUrl = await loadLogoDataUrl();
  const useCurrencyAwareTotal = Boolean(options?.currencyAwareTotal) && totalsByCurrency.size > 1;

  const headerFontSize = 7;
  const bodyFontSize = 7;
  const lineHeight = 8;
  const cellPadX = 1.5;
  const cellPadY = 1.5;

  let y = marginTop;

  const measureWrapped = (
    text: string,
    width: number,
    fontSize: number,
    bold: boolean,
    fontName: string,
  ) => wrapCellText(doc, text, Math.max(6, width - cellPadX * 2), fontSize, bold, fontName);

  const drawPageChrome = (includeLogoAndTitle: boolean) => {
    y = marginTop;
    if (includeLogoAndTitle) {
      if (logoDataUrl) {
        try {
          const logoW = 150;
          const logoH = 34;
          doc.addImage(logoDataUrl, 'PNG', (pageWidth - logoW) / 2, y, logoW, logoH);
          y += logoH + 4;
        } catch {
          // continue without logo
        }
      }
      doc.setTextColor(0, 0, 0);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text(title, pageWidth / 2, y + 10, { align: 'center' });
      y += 16;
    }
  };

  const drawTableHeader = () => {
    const headerLines = EXPORT_COLUMNS.map((label, i) =>
      measureWrapped(label, colWidths[i], headerFontSize, true, bodyFont),
    );
    const headerHeight = Math.max(
      18,
      ...headerLines.map((lines) => lines.length * lineHeight + cellPadY * 2),
    );

    let x = marginX;
    for (let i = 0; i < COL_COUNT; i += 1) {
      doc.setFillColor(255, 255, 0);
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.4);
      doc.rect(x, y, colWidths[i], headerHeight, 'F');
      doc.rect(x, y, colWidths[i], headerHeight, 'S');

      doc.setTextColor(0, 0, 0);
      doc.setFont(bodyFont, 'bold');
      doc.setFontSize(headerFontSize);
      const lines = headerLines[i];
      const textBlockH = lines.length * lineHeight;
      let textY = y + (headerHeight - textBlockH) / 2 + lineHeight - 1.5;
      const isAmount = i === AMOUNT_COL_INDEX;
      for (const line of lines) {
        if (isAmount) {
          doc.text(String(line), x + colWidths[i] - cellPadX, textY, { align: 'right' });
        } else {
          doc.text(String(line), x + colWidths[i] / 2, textY, { align: 'center' });
        }
        textY += lineHeight;
      }
      x += colWidths[i];
    }
    y += headerHeight;
  };

  const startNewPage = () => {
    doc.addPage();
    drawPageChrome(false);
    drawTableHeader();
  };

  const ensureSpace = (needed: number) => {
    if (y + needed <= pageHeight - marginBottom) return;
    startNewPage();
  };

  const drawRow = (values: string[], opts?: { bold?: boolean }) => {
    const bold = Boolean(opts?.bold);
    const wrapped = values.map((value, i) => {
      const fontName = i === AMOUNT_COL_INDEX && withRupee ? amountFont : bodyFont;
      return measureWrapped(value, colWidths[i], bodyFontSize, bold, fontName);
    });
    const rowHeight = Math.max(
      11,
      ...wrapped.map((lines) => lines.length * lineHeight + cellPadY * 2),
    );
    ensureSpace(rowHeight);

    let x = marginX;
    for (let i = 0; i < COL_COUNT; i += 1) {
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.35);
      doc.rect(x, y, colWidths[i], rowHeight, 'S');

      doc.setTextColor(0, 0, 0);
      const fontName = i === AMOUNT_COL_INDEX && withRupee ? amountFont : bodyFont;
      doc.setFont(fontName, bold ? 'bold' : 'normal');
      doc.setFontSize(bodyFontSize);

      const lines = wrapped[i];
      const textBlockH = lines.length * lineHeight;
      let textY = y + (rowHeight - textBlockH) / 2 + lineHeight - 1.5;
      const isAmount = i === AMOUNT_COL_INDEX;
      for (const line of lines) {
        if (isAmount) {
          doc.text(String(line), x + colWidths[i] - cellPadX, textY, { align: 'right' });
        } else {
          doc.text(String(line), x + colWidths[i] / 2, textY, { align: 'center' });
        }
        textY += lineHeight;
      }
      x += colWidths[i];
    }
    y += rowHeight;
  };

  drawPageChrome(true);
  drawTableHeader();

  for (const row of bodyRows) {
    drawRow(row);
  }

  if ((travelAllowanceSummary?.recordCount ?? 0) > 0) {
    const allowanceValues = Array.from({ length: COL_COUNT }, () => '');
    allowanceValues[0] = `Travel Allowances for ${context.monthLabel} ${context.yearLabel}`;
    const allowanceAmount = Number.isFinite(travelAllowanceTotal) ? travelAllowanceTotal : 0;
    allowanceValues[AMOUNT_COL_INDEX] = withRupee
      ? formatAmountWithRupee(allowanceAmount)
      : formatAmount(allowanceAmount);
    drawRow(allowanceValues, { bold: true });
  }

  const totalRowHeight = 14;
  ensureSpace(totalRowHeight);
  {
    let x = marginX;
    for (let i = 0; i < COL_COUNT; i += 1) {
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.35);
      doc.rect(x, y, colWidths[i], totalRowHeight, 'S');
      x += colWidths[i];
    }
    const amountColWidth = colWidths[AMOUNT_COL_INDEX];
    const amountColRight = marginX + usableWidth;
    const amountColLeft = amountColRight - amountColWidth;
    const totalAmountText = useCurrencyAwareTotal
      ? [...totalsByCurrency.entries()]
          .map(([code, amount]) => `${code} ${formatAmount(amount)}`)
          .join('  |  ')
      : withRupee
        ? formatAmountWithRupee(finalTotal)
        : formatAmount(finalTotal);

    doc.setTextColor(0, 0, 0);
    doc.setFont(withRupee && !useCurrencyAwareTotal ? amountFont : bodyFont, 'bold');
    doc.setFontSize(bodyFontSize);
    doc.text('Total :', amountColLeft - cellPadX, y + 10, { align: 'right' });
    doc.text(totalAmountText, amountColRight - cellPadX, y + 10, { align: 'right' });
    y += totalRowHeight;
  }

  const signatureHeight = 48;
  ensureSpace(signatureHeight + 6);
  y += 2;
  const half = usableWidth / 2;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.6);
  doc.rect(marginX, y, half, signatureHeight, 'S');
  doc.rect(marginX + half, y, half, signatureHeight, 'S');
  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Claimed by & Signature', marginX + half / 2, y + 12, { align: 'center' });
  doc.text('Approved by & Signature', marginX + half + half / 2, y + 12, { align: 'center' });

  const downloadName =
    options?.fileName ||
    buildExportFileName(context, options?.fileNameSuffix);
  downloadPdfBlob(doc, downloadName);
}

/**
 * Month/Year Export Data: two PDFs —
 * 1) International expenses only (USD / GBP / EUR)
 * 2) Domestic expenses + all Traveling Allowance records for the period
 */
export async function exportMonthExpensesAsSplitPdfs(
  rows: ExpenseRecord[],
  context: ExpenseExportContext,
): Promise<{ internationalCount: number; domesticTravelCount: number; pdfCount: number }> {
  const internationalRows = rows.filter(
    (row) => isInternationalExpenseRecord(row) && !isTravelAllowanceRecord(row),
  );
  const domesticTravelRows = rows.filter((row) => !isInternationalExpenseRecord(row));

  let pdfCount = 0;

  if (internationalRows.length > 0) {
    await exportExpensesToPdf(internationalRows, context, undefined, {
      fileName: buildMonthKindFileName('International', context.monthLabel),
      currencyAwareTotal: true,
      withRupee: false,
    });
    pdfCount += 1;
  }

  if (domesticTravelRows.length > 0) {
    if (pdfCount > 0) {
      await delay(400);
    }
    const outstationRows = domesticTravelRows.filter(isTravelAllowanceRecord);
    const travelAllowanceSummary =
      outstationRows.length > 0
        ? {
            recordCount: outstationRows.length,
            totalAmount: outstationRows.reduce((sum, row) => {
              const fromAllowance = Number(row.travelAllowanceAmount);
              if (Number.isFinite(fromAllowance)) return sum + fromAllowance;
              const fromAmount = Number(row.amount);
              return sum + (Number.isFinite(fromAmount) ? fromAmount : 0);
            }, 0),
          }
        : undefined;
    await exportExpensesToPdf(domesticTravelRows, context, travelAllowanceSummary, {
      fileName: buildMonthKindFileName('Domestic', context.monthLabel),
      withRupee: true,
    });
    pdfCount += 1;
  }

  return {
    internationalCount: internationalRows.length,
    domesticTravelCount: domesticTravelRows.length,
    pdfCount,
  };
}

/** @deprecated Use exportExpensesToPdf */
export const exportExpensesToExcel = exportExpensesToPdf;
