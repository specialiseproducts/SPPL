import { useEffect, useMemo, useState } from 'react';
import { Plus, Download, Edit, Trash2, Settings, Eye } from 'lucide-react';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { toast } from 'sonner';
import ExpenseFormModal from './ExpenseFormModal';
import {
  navigateToMyExpenseCreateReview,
  navigateToMyExpenseEdit,
  peekMyExpenseViewState,
  saveMyExpenseViewState,
  setMyExpenseCreateDraft,
} from '../utils/myExpenseNavigation';
import ExpenseImportModal from './ExpenseImportModal';
import ExpenseRateSettingsModal, {
  type ExpenseTravelRateSettings,
} from './ExpenseRateSettingsModal';
import PendingPreviousExpensesModal from './PendingPreviousExpensesModal';
import ExpenseExportVersionModal from './expenses/ExpenseExportVersionModal';
import type { UserRole } from '../App';
import { apiFetch } from '../services/api';
import { parseTravelRatesApiData } from '../utils/expenseTravelRatesFromApi';
import {
  fetchExpenseTravelRates,
  fetchExpenseExportVersionInfo,
  fetchExpensesForExport,
  fetchPendingPreviousExportExpenses,
  markExpenseExportStatuses,
  saveExpenseExportVersion,
  type ExpenseExportVersionInfo,
} from '../hooks/expenses/expensesApi';
import {
  useExpenseTravelRatesQuery,
  useExpensesListRows,
  useInvalidateExpenseTravelRates,
  useInvalidateExpensesList,
} from '../hooks/expenses/useExpensesQueries';
import { isQueryColdLoading } from '../utils/queryLoading';
import { useEmployeesListQuery } from '../hooks/employees/useEmployeesQuery';
import { sanitizeSelectOptionsUnique } from '../utils/sanitizeSelectOptions';
import {
  getEmployeeExitDate,
  isEmployeeActiveOnDate,
  todayLocalDateKey,
} from '../utils/employeeActiveStatus';
import {
  canCreate,
  canDelete,
  canEdit,
  canExport,
  isAdmin,
  isDeveloper,
  isSuperAdmin,
} from '../utils/accessControl';

import type { ExpenseRecord } from '../types/expenses';
import { ExpenseAuditStatusBadge } from './expenses/expenseAuditStatusBadge';
import {
  buildExpenseExportContext,
  exportMonthExpensesAsSplitPdfs,
} from '../utils/expenseExcelExport';
import ExpenseEditRequestModal from './expenses/ExpenseEditRequestModal';
import ExpenseMonthlyPreviewModal from './expenses/ExpenseMonthlyPreviewModal';

export type { ExpenseRecord } from '../types/expenses';

interface ExpensesTabProps {
  userRole: UserRole;
  /** When true, list and filters behave like a standard user (own records only); CRUD still follows userRole. Used for Admin/Super Admin "My Expenses" tab. */
  scopeSelfOnly?: boolean;
  currentUserName: string;
  currentEmployeeCode: string;
}

const MONTH_FILTER_OPTIONS = [
  { value: '01', label: 'January' },
  { value: '02', label: 'February' },
  { value: '03', label: 'March' },
  { value: '04', label: 'April' },
  { value: '05', label: 'May' },
  { value: '06', label: 'June' },
  { value: '07', label: 'July' },
  { value: '08', label: 'August' },
  { value: '09', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
];
const years = Array.from({ length: 11 }, (_, i) => (2020 + i).toString());

function formatExpenseAmountDisplay(amount: number, currency?: string): string {
  const formatted = Number(amount).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (currency === 'USD') return `$ ${formatted}`;
  if (currency === 'GBP') return `£ ${formatted}`;
  if (currency === 'EUR') return `€ ${formatted}`;
  return `₹${formatted}`;
}

const DEFAULT_TRAVEL_RATES: ExpenseTravelRateSettings = {
  car: { petrolDieselRate: 0, electricRate: 0 },
  bike: { petrolDieselRate: 0, electricRate: 0 },
};

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error ?? 'Request failed');
}

/** Table / export: show em dash when value is missing or blank */
function displayCell(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '—';
  const s = String(value).trim();
  return s === '' ? '—' : s;
}

function formatKm(km: number | undefined): string {
  if (km === undefined || km === null || Number.isNaN(Number(km))) return '—';
  return String(km);
}

function formatDateCell(iso: string | undefined): string {
  if (!iso || String(iso).trim() === '') return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB');
}

/** Ascending sort key for export only; invalid/missing dates sort last. */
function expenseDateSortKey(iso: string | undefined): number {
  if (!iso || String(iso).trim() === '') return Number.POSITIVE_INFINITY;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

/** Epoch ms for My Expenses table sort; invalid/missing → -Infinity so they sink when sorting desc. */
function expenseDateMsForDesc(iso: string | undefined): number {
  if (!iso || String(iso).trim() === '') return Number.NEGATIVE_INFINITY;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/**
 * My Expenses table: expense date descending (latest first).
 * Same date → createdAt desc, then expenseId desc for a stable order.
 */
function sortMyExpensesByDateDesc(rows: ExpenseRecord[]): ExpenseRecord[] {
  return [...rows].sort((a, b) => {
    const dateA = expenseDateMsForDesc(a.date);
    const dateB = expenseDateMsForDesc(b.date);
    if (dateA !== dateB) return dateB - dateA;
    const createdA = expenseDateMsForDesc(a.createdAt);
    const createdB = expenseDateMsForDesc(b.createdAt);
    if (createdA !== createdB) return createdB - createdA;
    return String(b.expenseId || '').localeCompare(String(a.expenseId || ''));
  });
}

/** Copy + ascending date order for export; same-date rows reversed within each group. */
function sortExpensesForExport(rows: ExpenseRecord[]): ExpenseRecord[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((a, b) => {
    const dateDiff = expenseDateSortKey(a.row.date) - expenseDateSortKey(b.row.date);
    if (dateDiff !== 0) return dateDiff;
    return b.index - a.index;
  });
  return indexed.map((item) => item.row);
}

const myExpensesApprovedBadgeStyle = {
  background: '#ECFDF3',
  color: '#027A48',
  borderRadius: '9999px',
  padding: '4px 12px',
  fontWeight: 500,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 'fit-content',
  whiteSpace: 'nowrap',
} as const;

const myExpensesRejectedBadgeStyle = {
  background: '#FEF3F2',
  color: '#B42318',
  borderRadius: '9999px',
  padding: '4px 12px',
  fontWeight: 500,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 'fit-content',
  whiteSpace: 'nowrap',
} as const;

export default function ExpensesTab({
  userRole,
  scopeSelfOnly = false,
  currentUserName,
  currentEmployeeCode,
}: ExpensesTabProps) {
  const employeesQuery = useEmployeesListQuery();
  const expensesQuery = useExpensesListRows();
  const invalidateExpensesList = useInvalidateExpensesList();
  const invalidateTravelRates = useInvalidateExpenseTravelRates();
  const travelRatesQuery = useExpenseTravelRatesQuery(isSuperAdmin(userRole));

  const expenses = expensesQuery.expenses;
  const travelRates = travelRatesQuery.data ?? DEFAULT_TRAVEL_RATES;

  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isRateSettingsOpen, setIsRateSettingsOpen] = useState(false);
  const [editRequestOpen, setEditRequestOpen] = useState(false);
  const [editRequestRecord, setEditRequestRecord] = useState<ExpenseRecord | null>(null);
  const [pendingPreviousModalOpen, setPendingPreviousModalOpen] = useState(false);
  const [pendingPreviousExpenses, setPendingPreviousExpenses] = useState<ExpenseRecord[]>([]);
  const [pendingExportCurrentRows, setPendingExportCurrentRows] = useState<ExpenseRecord[]>([]);
  const [isExportSubmitting, setIsExportSubmitting] = useState(false);
  const [exportVersionModalOpen, setExportVersionModalOpen] = useState(false);
  const [exportVersionInfo, setExportVersionInfo] = useState<ExpenseExportVersionInfo | null>(null);
  const [exportVersionLatestRows, setExportVersionLatestRows] = useState<ExpenseRecord[]>([]);
  const [exportVersionEmployeeCode, setExportVersionEmployeeCode] = useState('');
  const [exportVersionIncludedPrevious, setExportVersionIncludedPrevious] = useState<
    ExpenseRecord[]
  >([]);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewEmployeeCode, setPreviewEmployeeCode] = useState('');
  const [selectedEmployee, setSelectedEmployee] = useState<string>(
    () => peekMyExpenseViewState()?.selectedEmployee ?? 'all',
  );
  const [selectedMonth, setSelectedMonth] = useState<string>(
    () => peekMyExpenseViewState()?.selectedMonth ?? 'all',
  );
  const [selectedYear, setSelectedYear] = useState<string>(
    () => peekMyExpenseViewState()?.selectedYear ?? 'all',
  );

  const privileged = !scopeSelfOnly && (isAdmin(userRole) || isDeveloper(userRole));
  const canCreateRecords = canCreate(userRole);
  const canEditRecords = canEdit(userRole);
  const canDeleteRecords = canDelete(userRole);
  const canExportRecords = canExport(userRole);

  const employeeFilterOptions = useMemo(() => {
    const today = todayLocalDateKey();
    const names = (employeesQuery.data ?? [])
      .filter((user) => isEmployeeActiveOnDate(getEmployeeExitDate(user), today))
      .map((user) => user.name);
    return sanitizeSelectOptionsUnique(names);
  }, [employeesQuery.data]);

  useEffect(() => {
    const saved = peekMyExpenseViewState();
    if (saved?.scrollY != null) {
      requestAnimationFrame(() => {
        window.scrollTo(0, saved.scrollY ?? 0);
      });
    }
  }, []);

  useEffect(() => {
    if (expensesQuery.isError && expensesQuery.data === undefined) {
      console.error('Expenses fetch error:', expensesQuery.error);
      toast.error('Failed to load expenses');
    }
  }, [expensesQuery.isError, expensesQuery.error, expensesQuery.data]);

  useEffect(() => {
    if (travelRatesQuery.isError && travelRatesQuery.data === undefined) {
      console.error('Travel rates fetch error:', travelRatesQuery.error);
      toast.error(getErrorMessage(travelRatesQuery.error));
    }
  }, [travelRatesQuery.isError, travelRatesQuery.error, travelRatesQuery.data]);

  const handleSaveTravelRates = async (rates: ExpenseTravelRateSettings) => {
    try {
      const res = (await apiFetch('/api/expenses/settings/travel-rates', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rates),
      })) as { success?: boolean; message?: string; data?: unknown };
      const parsed = parseTravelRatesApiData(res?.data);
      if (!res?.success || !parsed) {
        throw new Error(
          typeof res?.message === 'string' && res.message.trim()
            ? res.message
            : 'Failed to save settings'
        );
      }
      setIsRateSettingsOpen(false);
      toast.success('Expense rate settings saved');
      void invalidateTravelRates();
    } catch (error) {
      toast.error(getErrorMessage(error));
      throw error;
    }
  };

  const handleReviewCreateExpense = (expense: ExpenseRecord) => {
    saveMyExpenseViewState({
      searchTerm: '',
      selectedEmployee,
      selectedMonth,
      selectedYear,
      scopeSelfOnly: Boolean(scopeSelfOnly),
      scrollY: window.scrollY,
    });
    setMyExpenseCreateDraft(expense);
    setIsFormModalOpen(false);
    navigateToMyExpenseCreateReview();
  };

  const handleOpenEditExpense = (expense: ExpenseRecord) => {
    saveMyExpenseViewState({
      searchTerm: '',
      selectedEmployee,
      selectedMonth,
      selectedYear,
      scopeSelfOnly: Boolean(scopeSelfOnly),
      scrollY: window.scrollY,
    });
    navigateToMyExpenseEdit(expense.expenseId);
  };

  const handleDeleteExpense = async (expenseId: string) => {
    const expense = expenses.find((entry) => entry.expenseId === expenseId);
    if (!expense) {
      return;
    }

    if (!window.confirm(`Are you sure you want to delete this expense record for ${expense.employeeName}?`)) {
      return;
    }

    try {
      const payload = await apiFetch(`/api/expenses/${encodeURIComponent(expenseId)}`, {
        method: 'DELETE',
      });
      if (!payload.success) {
        throw new Error('Delete failed');
      }

      void invalidateExpensesList();
      toast.success('Expense Record Deleted');
    } catch (error) {
      console.error('Delete expense error:', error);
      toast.error(getErrorMessage(error));
    }
  };

  const handleImportSuccess = (importedExpenses: ExpenseRecord[]) => {
    void invalidateExpensesList();
    setIsImportModalOpen(false);
    toast.success(`Successfully imported ${importedExpenses.length} expense records`);
  };

  const filteredExpenses = useMemo(() => {
    const filtered = expenses.filter((expense) => {
      if (!privileged && expense.employeeName !== currentUserName) {
        return false;
      }

      if (privileged && selectedEmployee !== 'all' && expense.employeeName !== selectedEmployee) {
        return false;
      }

      if (selectedMonth !== 'all' && !expense.monthYear.startsWith(`${selectedMonth}-`)) {
        return false;
      }

      if (selectedYear !== 'all' && !expense.monthYear.endsWith(`-${selectedYear}`)) {
        return false;
      }

      return true;
    });
    // Sort the full filtered set (all loaded pages) by expense date desc for the table.
    return sortMyExpensesByDateDesc(filtered);
  }, [
    expenses,
    privileged,
    currentUserName,
    selectedEmployee,
    selectedMonth,
    selectedYear,
  ]);

  const filteredTotalAmount = useMemo(
    () =>
      filteredExpenses.reduce(
        (sum, expense) =>
          sum + (Number.isFinite(Number(expense.amount)) ? Number(expense.amount) : 0),
        0
      ),
    [filteredExpenses]
  );

  const handleExportData = async () => {
    // 1) Resolve employee being exported — required; never guess or skip.
    let exportEmployeeCode = '';
    if (privileged) {
      if (selectedEmployee === 'all') {
        toast.error('Select an employee before exporting.');
        return;
      }
      const match = (employeesQuery.data ?? []).find((u) => u.name === selectedEmployee);
      exportEmployeeCode = String(match?.employee_code || match?.employeeCode || '').trim();
    } else {
      exportEmployeeCode = String(currentEmployeeCode || '').trim();
    }
    if (!exportEmployeeCode) {
      toast.error('Unable to determine the employee for this export. Please try again.');
      return;
    }

    // 2) Resolve export period from active filters only — required; never infer from rows.
    if (selectedMonth === 'all' || selectedYear === 'all') {
      toast.error('Select both Month and Year before exporting.');
      return;
    }
    const exportMonth = String(selectedMonth).trim().padStart(2, '0');
    const exportYear = String(selectedYear).trim();
    if (
      !/^\d{2}$/.test(exportMonth) ||
      Number(exportMonth) < 1 ||
      Number(exportMonth) > 12 ||
      !/^\d{4}$/.test(exportYear)
    ) {
      toast.error('Select both Month and Year before exporting.');
      return;
    }

    // 3) Fetch ALL matching month/year records from backend (not Load More / FE pages).
    let rows: ExpenseRecord[] = [];
    try {
      setIsExportSubmitting(true);
      const allMatching = await fetchExpensesForExport({
        month: exportMonth,
        year: exportYear,
        employeeCode: exportEmployeeCode,
      });
      rows = sortExpensesForExport(allMatching);
      if (rows.length === 0) {
        toast.info('No expense rows to export for the current filters.');
        return;
      }

      const allApproved = rows.every(
        (expense) => (expense.auditStatus ?? 'Pending') === 'Approved'
      );
      if (!allApproved) {
        toast.error(
          'Export failed. Some records are not Approved. All matching records must be Approved before exporting.'
        );
        return;
      }

      // 4) Always check previous approved-but-not-exported expenses before PDF export.
      const pending = await fetchPendingPreviousExportExpenses({
        month: exportMonth,
        year: exportYear,
        employeeCode: exportEmployeeCode,
      });
      if (pending.length > 0) {
        setPendingExportCurrentRows(rows);
        setPendingPreviousExpenses(pending);
        setPendingPreviousModalOpen(true);
        return;
      }

      const versionInfo = await fetchExpenseExportVersionInfo({
        month: exportMonth,
        year: exportYear,
        employeeCode: exportEmployeeCode,
      });
      if (versionInfo.datasetChanged) {
        setExportVersionEmployeeCode(exportEmployeeCode);
        setExportVersionLatestRows(rows);
        setExportVersionInfo(versionInfo);
        setExportVersionModalOpen(true);
        return;
      }

      await runCurrentMonthExport(rows, [], {
        advanceVersion: !versionInfo.hasPrevious,
        exportEmployeeCode,
        exportMonth,
        exportYear,
      });
    } catch (error) {
      console.error('Expense export fetch error:', error);
      toast.error(getErrorMessage(error));
      return;
    } finally {
      setIsExportSubmitting(false);
    }
  };

  const runCurrentMonthExport = async (
    currentRows: ExpenseRecord[],
    includedPrevious: ExpenseRecord[] = [],
    options: {
      advanceVersion?: boolean;
      markExported?: boolean;
      exportEmployeeCode?: string;
      exportMonth?: string;
      exportYear?: string;
    } = {},
  ) => {
    const previousSorted = sortExpensesForExport(includedPrevious);
    const exportRows =
      previousSorted.length > 0 ? [...previousSorted, ...currentRows] : currentRows;
    const advanceVersion = Boolean(options.advanceVersion);
    const markExported = options.markExported !== false;
    const exportMonth =
      String(options.exportMonth || (selectedMonth !== 'all' ? selectedMonth : '')).trim();
    const exportYear =
      String(options.exportYear || (selectedYear !== 'all' ? selectedYear : '')).trim();
    const exportEmployeeCode = String(options.exportEmployeeCode || '').trim();

    try {
      setIsExportSubmitting(true);
      const context = buildExpenseExportContext(currentRows, {
        privileged,
        selectedEmployee,
        selectedMonth,
        selectedYear,
        currentUserName,
      });
      const splitResult = await exportMonthExpensesAsSplitPdfs(exportRows, context);
      if (splitResult.pdfCount === 0) {
        toast.info('No expense rows to export for the current filters.');
        return;
      }

      const exportBatch = `export-${Date.now()}`;
      const idsToMarkExported = [
        ...new Set(
          [...includedPrevious, ...currentRows]
            .map((r) => r.expenseId)
            .filter(Boolean),
        ),
      ];
      if (markExported && idsToMarkExported.length > 0) {
        try {
          await markExpenseExportStatuses({
            expenseIds: idsToMarkExported,
            status: 'Exported',
            exportedMonth: exportMonth || undefined,
            exportedYear: exportYear || undefined,
            exportBatch,
          });
          void invalidateExpensesList();
        } catch (markError) {
          console.error('Mark exported status error:', markError);
          toast.error(
            `PDF downloaded, but export status could not be updated: ${getErrorMessage(markError)}`,
          );
          toast.success(
            `Exported ${exportRows.length} expense record(s) across ${splitResult.pdfCount} PDF(s)`,
          );
          return;
        }
      }

      if (advanceVersion && exportMonth && exportYear && exportEmployeeCode) {
        try {
          await saveExpenseExportVersion({
            month: exportMonth,
            year: exportYear,
            employeeCode: exportEmployeeCode,
            expenseIds: idsToMarkExported,
            exportBatch,
          });
        } catch (versionError) {
          console.error('Save export version error:', versionError);
          toast.error(
            `PDF downloaded, but export version could not be saved: ${getErrorMessage(versionError)}`,
          );
        }
      }

      toast.success(
        `Exported ${exportRows.length} expense record(s) across ${splitResult.pdfCount} PDF(s)`,
      );
    } catch (error) {
      console.error('Expense export error:', error);
      toast.error(getErrorMessage(error));
    } finally {
      setIsExportSubmitting(false);
    }
  };

  const closeExportVersionModal = () => {
    if (isExportSubmitting) return;
    setExportVersionModalOpen(false);
    setExportVersionInfo(null);
    setExportVersionLatestRows([]);
    setExportVersionEmployeeCode('');
    setExportVersionIncludedPrevious([]);
  };

  const handleExportVersionChoice = async (choice: 'previous' | 'latest') => {
    const info = exportVersionInfo;
    const latestRows = exportVersionLatestRows;
    const code = exportVersionEmployeeCode;
    const includedPrevious = exportVersionIncludedPrevious;
    if (!info || latestRows.length === 0) {
      closeExportVersionModal();
      return;
    }
    const exportMonth = String(selectedMonth).trim().padStart(2, '0');
    const exportYear = String(selectedYear).trim();
    setExportVersionModalOpen(false);

    if (choice === 'previous') {
      const idSet = new Set(info.previousExpenseIds);
      const previousRows = sortExpensesForExport(
        latestRows.filter((row) => idSet.has(String(row.expenseId || '').trim())),
      );
      if (previousRows.length === 0) {
        toast.error('Previously exported records could not be loaded for this month.');
        closeExportVersionModal();
        return;
      }
      await runCurrentMonthExport(previousRows, includedPrevious, {
        advanceVersion: false,
        // Mark only the rows included in this PDF (previous snapshot + any prior-month includes).
        // Newly approved records are not in previousRows, so they stay unexported.
        markExported: true,
        exportEmployeeCode: code,
        exportMonth,
        exportYear,
      });
    } else {
      await runCurrentMonthExport(latestRows, includedPrevious, {
        advanceVersion: true,
        markExported: true,
        exportEmployeeCode: code,
        exportMonth,
        exportYear,
      });
    }

    setExportVersionInfo(null);
    setExportVersionLatestRows([]);
    setExportVersionEmployeeCode('');
    setExportVersionIncludedPrevious([]);
  };

  const continueExportAfterPreviousMonths = async (
    currentRows: ExpenseRecord[],
    includedPrevious: ExpenseRecord[],
  ) => {
    const exportMonth = String(selectedMonth).trim().padStart(2, '0');
    const exportYear = String(selectedYear).trim();
    let exportEmployeeCode = String(currentEmployeeCode || '').trim();
    if (privileged && selectedEmployee !== 'all') {
      const match = (employeesQuery.data ?? []).find((u) => u.name === selectedEmployee);
      exportEmployeeCode = String(match?.employee_code || match?.employeeCode || '').trim();
    }

    try {
      const versionInfo = await fetchExpenseExportVersionInfo({
        month: exportMonth,
        year: exportYear,
        employeeCode: exportEmployeeCode,
      });
      if (versionInfo.datasetChanged) {
        setExportVersionEmployeeCode(exportEmployeeCode);
        setExportVersionLatestRows(currentRows);
        setExportVersionIncludedPrevious(includedPrevious);
        setExportVersionInfo(versionInfo);
        setExportVersionModalOpen(true);
        return;
      }
      await runCurrentMonthExport(currentRows, includedPrevious, {
        advanceVersion: !versionInfo.hasPrevious,
        markExported: true,
        exportEmployeeCode,
        exportMonth,
        exportYear,
      });
    } catch (error) {
      console.error('Expense export version check error:', error);
      await runCurrentMonthExport(currentRows, includedPrevious);
    }
  };

  const closePendingPreviousModal = () => {
    if (isExportSubmitting) return;
    setPendingPreviousModalOpen(false);
    setPendingPreviousExpenses([]);
    setPendingExportCurrentRows([]);
  };

  const handleIncludeSelectedPrevious = async (selected: ExpenseRecord[]) => {
    setPendingPreviousModalOpen(false);
    const currentRows = pendingExportCurrentRows;
    setPendingPreviousExpenses([]);
    setPendingExportCurrentRows([]);
    await continueExportAfterPreviousMonths(currentRows, selected);
  };

  const handleSkipSelectedPrevious = async (selected: ExpenseRecord[]) => {
    const ids = selected.map((r) => r.expenseId).filter(Boolean);
    if (ids.length === 0) {
      toast.info('Select at least one expense to skip.');
      return;
    }
    try {
      setIsExportSubmitting(true);
      await markExpenseExportStatuses({
        expenseIds: ids,
        status: 'Skipped',
      });
      void invalidateExpensesList();
      setPendingPreviousModalOpen(false);
      const currentRows = pendingExportCurrentRows;
      setPendingPreviousExpenses([]);
      setPendingExportCurrentRows([]);
      setIsExportSubmitting(false);
      await continueExportAfterPreviousMonths(currentRows, []);
    } catch (error) {
      console.error('Skip previous expenses error:', error);
      toast.error(getErrorMessage(error));
      setIsExportSubmitting(false);
    }
  };

  /** Legacy name from template download — same as CSV export (avoids stale JSX / hot-reload crashes). */
  const handleDownloadTemplate = handleExportData;

  const isInitialLoading = isQueryColdLoading(expensesQuery);
  const showEmptyState =
    !isInitialLoading && !expensesQuery.isError && filteredExpenses.length === 0;

  return (
    <Card className="p-6">
      <div className="flex justify-end mb-6">
        <div className="flex gap-2">
          {canExportRecords && (
            <Button
              onClick={handleDownloadTemplate}
              variant="outline"
              className="gap-2"
              disabled={isExportSubmitting}
            >
              <Download className="w-4 h-4" />
              Export Data
            </Button>
          )}
          {isSuperAdmin(userRole) && (
            <Button
              type="button"
              onClick={() => setIsRateSettingsOpen(true)}
              variant="outline"
              size="icon"
              title="Expense rate settings"
            >
              <Settings className="w-4 h-4" />
            </Button>
          )}
          {canCreateRecords && (
            <Button
              onClick={() => setIsFormModalOpen(true)}
              className="bg-[#007BFF] hover:bg-[#0056b3] gap-2"
            >
              <Plus className="w-4 h-4" />
              Create New Record
            </Button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="space-y-4 mb-4">
        {privileged ? (
          <div className="grid grid-cols-1 gap-4 md:max-w-xs">
            <div className="space-y-2">
              <label className="text-sm">Employee Name</label>
              <Select value={selectedEmployee} onValueChange={setSelectedEmployee}>
                <SelectTrigger>
                  <SelectValue placeholder="All Employees" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Employees</SelectItem>
                  {employeeFilterOptions.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-2 min-w-0">
            <label className="text-sm">Month</label>
            <Select value={selectedMonth} onValueChange={setSelectedMonth}>
              <SelectTrigger>
                <SelectValue placeholder="All Months" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Months</SelectItem>
                {MONTH_FILTER_OPTIONS.map((month) => (
                  <SelectItem key={month.value} value={month.value}>
                    {month.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2 min-w-0">
            <label className="text-sm">Year</label>
            <Select value={selectedYear} onValueChange={setSelectedYear}>
              <SelectTrigger>
                <SelectValue placeholder="All Years" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Years</SelectItem>
                {years.map((year) => (
                  <SelectItem key={year} value={year}>
                    {year}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2 min-w-0">
            <label className="text-sm">Total Amount</label>
            <Button
              type="button"
              variant="outline"
              disabled
              aria-readonly
              className="w-full justify-start font-normal cursor-default opacity-100 h-9"
            >
              Total Amount ₹{filteredTotalAmount.toLocaleString('en-IN')}
            </Button>
          </div>

          <div className="space-y-2 min-w-0">
            <label className="text-sm">Preview</label>
            <Button
              type="button"
              variant="outline"
              className="w-full gap-2 h-9"
              disabled={selectedMonth === 'all' || selectedYear === 'all'}
              onClick={() => {
                let code = String(currentEmployeeCode || '').trim();
                if (privileged) {
                  if (selectedEmployee === 'all') {
                    toast.error('Select an employee before previewing.');
                    return;
                  }
                  const match = (employeesQuery.data ?? []).find((u) => u.name === selectedEmployee);
                  code = String(match?.employee_code || match?.employeeCode || '').trim();
                }
                if (!code) {
                  toast.error('Unable to determine the employee for this preview.');
                  return;
                }
                setPreviewEmployeeCode(code);
                setIsPreviewOpen(true);
              }}
            >
              <Eye className="w-4 h-4" />
              Preview
            </Button>
          </div>
        </div>
      </div>

      {/* Expenses Table */}
      <div className="border rounded-lg overflow-hidden">
        <TooltipProvider>
          <div className="w-full overflow-x-auto">
          <Table className="min-w-[1280px]">
            <TableHeader>
              <TableRow className="bg-gray-50">
                <TableHead className="whitespace-nowrap">Sr. #</TableHead>
                <TableHead className="whitespace-nowrap">Status</TableHead>
                <TableHead className="whitespace-nowrap">Expense Head</TableHead>
                <TableHead className="whitespace-nowrap">Sub Category</TableHead>
                <TableHead className="whitespace-nowrap">City</TableHead>
                <TableHead className="whitespace-nowrap">Purpose</TableHead>
                <TableHead className="whitespace-nowrap">From</TableHead>
                <TableHead className="whitespace-nowrap">To</TableHead>
                <TableHead className="whitespace-nowrap">Return</TableHead>
                <TableHead className="whitespace-nowrap">Kilometers (km)</TableHead>
                <TableHead className="whitespace-nowrap">Stay date (from)</TableHead>
                <TableHead className="whitespace-nowrap">Stay date (to)</TableHead>
                <TableHead className="whitespace-nowrap">Service Provider</TableHead>
                <TableHead className="whitespace-nowrap">Bill Number</TableHead>
                <TableHead className="whitespace-nowrap">Date</TableHead>
                <TableHead className="whitespace-nowrap text-right">Amount</TableHead>
                <TableHead className="whitespace-nowrap">Document</TableHead>
                <TableHead className="whitespace-nowrap">Supporting doc.</TableHead>
                <TableHead className="whitespace-nowrap">Fuel type</TableHead>
                {privileged && <TableHead className="whitespace-nowrap">Employee Name</TableHead>}
                <TableHead className="whitespace-nowrap">Month-Year</TableHead>
                <TableHead className="whitespace-nowrap">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isInitialLoading ? (
                <TableRow>
                  <TableCell colSpan={privileged ? 22 : 21} className="text-center py-8 text-gray-500">
                    Loading expense records…
                  </TableCell>
                </TableRow>
              ) : showEmptyState ? (
                <TableRow>
                  <TableCell colSpan={privileged ? 22 : 21} className="text-center py-8 text-gray-500">
                    No expense records found
                  </TableCell>
                </TableRow>
              ) : (
                filteredExpenses.map((expense, index) => {
                  const auditStatus = expense.auditStatus ?? 'Pending';
                  const showEditAction =
                    canEditRecords && (auditStatus === 'Pending' || auditStatus === 'Rejected');
                  const isOwnedExpense =
                    String(expense.employeeId || '').trim() === String(currentEmployeeCode || '').trim();
                  const canRequestEditPermission = auditStatus === 'Approved' && isOwnedExpense;
                  return (
                  <TableRow
                    key={expense.expenseId}
                    className={index % 2 === 0 ? 'bg-white' : 'bg-gray-50'}
                    onDoubleClick={() => {
                      if (!canRequestEditPermission) return;
                      setEditRequestRecord(expense);
                      setEditRequestOpen(true);
                    }}
                  >
                    <TableCell className="whitespace-nowrap">{index + 1}</TableCell>
                    <TableCell>
                      {auditStatus === 'Approved' ? (
                        <span style={myExpensesApprovedBadgeStyle}>Approved</span>
                      ) : auditStatus === 'Rejected' ? (
                        <span style={myExpensesRejectedBadgeStyle}>Rejected</span>
                      ) : (
                        <ExpenseAuditStatusBadge label={auditStatus} />
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs bg-blue-100 text-blue-800">
                        {expense.expenseHead}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="text-sm text-gray-800">
                        {expense.subCategory?.trim() ? expense.subCategory : '—'}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-[10rem]">
                      <div className="truncate" title={expense.location || undefined}>
                        {displayCell(expense.location)}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[10rem]">
                      <div className="truncate" title={expense.purpose || undefined}>
                        {displayCell(expense.purpose)}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[8rem]">
                      <div className="truncate" title={expense.fromLocation || undefined}>
                        {displayCell(expense.fromLocation)}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[8rem]">
                      <div className="truncate" title={expense.toLocation || undefined}>
                        {displayCell(expense.toLocation)}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[6rem]">
                      <div className="truncate" title={expense.returnType || undefined}>
                        {displayCell(expense.returnType)}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {formatKm(expense.kilometers)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatDateCell(expense.stayDateFrom)}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDateCell(expense.stayDateTo)}</TableCell>
                    <TableCell>{displayCell(expense.serviceProvider)}</TableCell>
                    <TableCell>{displayCell(expense.billNumber)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {expense.date ? new Date(expense.date).toLocaleDateString('en-GB') : '—'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {formatExpenseAmountDisplay(expense.amount, expense.currency)}
                    </TableCell>
                    <TableCell>
                      {expense.documents && expense.documents.length > 0 ? (
                        <a
                          href={expense.documents[0].fileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: '32px',
                            height: '32px',
                            border: '1.5px solid #2563eb',
                            borderRadius: '6px',
                            color: '#2563eb',
                            textDecoration: 'none',
                            cursor: 'pointer',
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.backgroundColor = '#eff6ff';
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.backgroundColor = 'transparent';
                          }}
                        >
                          👁
                        </a>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {expense.supportingDocument ??
                        (expense.documents && expense.documents.length > 0 ? 'Yes' : 'No')}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{displayCell(expense.fuelType)}</TableCell>
                    {privileged && <TableCell>{displayCell(expense.employeeName)}</TableCell>}
                    <TableCell className="whitespace-nowrap">{displayCell(expense.monthYear)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        {showEditAction && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              onClick={() => handleOpenEditExpense(expense)}
                              className="text-[#1D4ED8] hover:text-[#1e40af] transition-colors"
                            >
                              <Edit className="w-5 h-5" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>Edit Expense</p>
                          </TooltipContent>
                        </Tooltip>
                        )}
                        {canDeleteRecords && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              onClick={() => handleDeleteExpense(expense.expenseId)}
                              className="text-[#EF4444] hover:text-[#dc2626] transition-colors"
                            >
                              <Trash2 className="w-5 h-5" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>Delete Expense</p>
                          </TooltipContent>
                        </Tooltip>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          </div>
        </TooltipProvider>
        {expensesQuery.hasNextPage && (
          <div className="flex justify-end border-t px-4 py-3">
            <Button
              variant="outline"
              size="sm"
              disabled={expensesQuery.isFetchingNextPage}
              onClick={() => void expensesQuery.fetchNextPage()}
            >
              {expensesQuery.isFetchingNextPage ? 'Loading…' : 'Load more expenses'}
            </Button>
          </div>
        )}
      </div>

      {/* Modals */}
      <ExpenseMonthlyPreviewModal
        isOpen={isPreviewOpen}
        month={selectedMonth}
        year={selectedYear}
        employeeCode={previewEmployeeCode}
        onClose={() => setIsPreviewOpen(false)}
      />

      {canCreateRecords && <ExpenseFormModal
        isOpen={isFormModalOpen}
        onClose={() => setIsFormModalOpen(false)}
        onReview={handleReviewCreateExpense}
        isAdmin={privileged}
        currentEmployeeCode={currentEmployeeCode}
        currentUserName={currentUserName}
      />}

      {canCreateRecords && <ExpenseImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportSuccess={handleImportSuccess}
        isAdmin={privileged}
        currentEmployeeCode={currentEmployeeCode}
        currentUserName={currentUserName}
      />}

      {isSuperAdmin(userRole) && (
        <ExpenseRateSettingsModal
          isOpen={isRateSettingsOpen}
          onClose={() => setIsRateSettingsOpen(false)}
          initialRates={travelRates}
          loadRates={fetchExpenseTravelRates}
          onSave={handleSaveTravelRates}
        />
      )}

      <ExpenseExportVersionModal
        isOpen={exportVersionModalOpen}
        previousCount={exportVersionInfo?.previousCount ?? 0}
        latestCount={exportVersionInfo?.latestCount ?? 0}
        monthLabel={
          selectedMonth !== 'all' && selectedYear !== 'all'
            ? `${MONTH_FILTER_OPTIONS.find((m) => m.value === selectedMonth)?.label || selectedMonth} ${selectedYear}`
            : undefined
        }
        isSubmitting={isExportSubmitting}
        onChoose={handleExportVersionChoice}
        onCancel={closeExportVersionModal}
      />

      <PendingPreviousExpensesModal
        isOpen={pendingPreviousModalOpen}
        expenses={pendingPreviousExpenses}
        isSubmitting={isExportSubmitting}
        onIncludeSelected={handleIncludeSelectedPrevious}
        onSkipSelected={handleSkipSelectedPrevious}
        onCancel={closePendingPreviousModal}
      />
      <ExpenseEditRequestModal
        isOpen={editRequestOpen}
        onClose={() => {
          setEditRequestOpen(false);
          setEditRequestRecord(null);
        }}
        record={editRequestRecord}
      />
    </Card>
  );
}