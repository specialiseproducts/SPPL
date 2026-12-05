import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Upload, AlertTriangle, CheckCircle2, Save } from 'lucide-react';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import {
  finalizePayrollAttendanceMonth,
  importPayrollAttendanceMonth,
  savePayrollAttendanceDraft,
  updatePayrollAttendanceDay,
} from '../../hooks/payroll/payrollApi';
import {
  useAttendanceEmployeeMonthQuery,
  useAttendanceMonthQuery,
  useInvalidatePayrollQueries,
} from '../../hooks/payroll/usePayrollQueries';
import { parsePayrollAttendanceFile } from '../../utils/payrollAttendanceExcel';
import { isQueryColdLoading } from '../../utils/queryLoading';
import { registerAttendanceLeaveGuard } from '../../utils/attendanceUnsavedGuard';
import type { PayrollAttendanceDay } from '../../types/payroll';
import TwentyFourHourTimeInput from './TwentyFourHourTimeInput';
import AttendanceReviewCalendar from './AttendanceReviewCalendar';
import AttendanceDayEditDialog from './AttendanceDayEditDialog';
import AttendanceMonthSummaryCards from './AttendanceMonthSummaryCards';
import { buildAttendanceMonthSummary } from '../../utils/attendanceMonthSummary';
import { deriveAttendanceStatus } from '../../utils/attendanceCalendarRules';

const MONTHS = [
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

type Step = 'upload' | 'missing' | 'review' | 'finalize';

const VALID_STEPS = new Set<Step>(['upload', 'missing', 'review', 'finalize']);

function normalizeStep(value: unknown): Step | null {
  const s = String(value || '').trim() as Step;
  return VALID_STEPS.has(s) ? s : null;
}

function timesEqual(a?: string | null, b?: string | null): boolean {
  return String(a || '').trim() === String(b || '').trim();
}

export default function AttendanceTab() {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [step, setStep] = useState<Step>('upload');
  const [uploading, setUploading] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftStatus, setDraftStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [importErrors, setImportErrors] = useState<Array<{ message: string }>>([]);
  const [importWarnings, setImportWarnings] = useState<Array<{ message: string }>>([]);
  const [selectedEmployeeCode, setSelectedEmployeeCode] = useState('');
  const [reviewedEmployeeCodes, setReviewedEmployeeCodes] = useState<string[]>([]);
  const [editDrafts, setEditDrafts] = useState<
    Record<string, { inTime: string; outTime: string }>
  >({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [selectedUploadFileName, setSelectedUploadFileName] = useState('');
  const [displayedUploadFileName, setDisplayedUploadFileName] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [editDialogDay, setEditDialogDay] = useState<PayrollAttendanceDay | null>(null);
  const [editDialogDate, setEditDialogDate] = useState<string | null>(null);
  const [editDialogLwhMode, setEditDialogLwhMode] = useState(false);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);
  const leaveResolverRef = useRef<((proceed: boolean) => void) | null>(null);
  const resumedMonthKeyRef = useRef<string | null>(null);
  const baselineDraftsRef = useRef<Record<string, { inTime: string; outTime: string }>>({});
  /** Monotonic token so older autosave responses cannot overwrite newer state. */
  const draftSaveGenRef = useRef(0);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autosaveEnabledRef = useRef(false);
  const invalidate = useInvalidatePayrollQueries();

  const monthQuery = useAttendanceMonthQuery(year, month, true);
  const monthData = monthQuery.data;
  const employees = monthData?.employees ?? [];
  const missingPunches = monthData?.missingPunches ?? [];
  const monthStatus = String(monthData?.month?.status || '').trim();
  const isFinalized = monthStatus === 'Finalized';
  const monthKey = monthData?.month?.monthKey || `${year}-${String(month).padStart(2, '0')}`;

  useEffect(() => {
    if (!employees.length) {
      setSelectedEmployeeCode('');
      return;
    }
    setSelectedEmployeeCode((current) => {
      if (current && employees.some((e) => e.employeeCode === current)) return current;
      const fromDraft = String(monthData?.month?.selectedEmployeeCode || '').trim();
      if (fromDraft && employees.some((e) => e.employeeCode === fromDraft)) return fromDraft;
      return employees[0].employeeCode;
    });
  }, [employees, monthData?.month?.selectedEmployeeCode]);

  /** Resume draft workflow when a Draft month loads. */
  useEffect(() => {
    const record = monthData?.month;
    if (!record || String(record.status || '').trim() !== 'Draft') {
      resumedMonthKeyRef.current = null;
      return;
    }
    if (resumedMonthKeyRef.current === record.monthKey) return;
    resumedMonthKeyRef.current = record.monthKey;

    const restored = normalizeStep(record.workflowStep);
    if (restored && restored !== 'upload') {
      setStep(restored);
    } else if ((record.missingPunchCount || 0) > 0) {
      setStep('missing');
    } else if ((record.employeeCount || 0) > 0) {
      setStep('review');
    }
    if (Array.isArray(record.reviewedEmployeeCodes)) {
      setReviewedEmployeeCodes(record.reviewedEmployeeCodes);
    }
    if (record.draftSavedAt) {
      toast.message(`Draft resumed for ${MONTHS[record.month - 1]} ${record.year}`);
      setDraftStatus('saved');
    }
  }, [monthData?.month]);

  const employeeQuery = useAttendanceEmployeeMonthQuery(
    selectedEmployeeCode,
    year,
    month,
    Boolean(selectedEmployeeCode) && (step === 'review' || step === 'finalize' || step === 'missing'),
  );

  const days = employeeQuery.data?.days ?? [];
  const employeeLocation = employeeQuery.data?.location ?? null;
  const employeeLeaveRequests = useMemo(() => {
    const approved = employeeQuery.data?.approvedLeave ?? [];
    const pending = employeeQuery.data?.pendingLeave ?? [];
    return [...approved, ...pending];
  }, [employeeQuery.data?.approvedLeave, employeeQuery.data?.pendingLeave]);

  const employeeMonthSummary = useMemo(() => {
    if (!selectedEmployeeCode || !(step === 'review' || step === 'finalize')) return null;
    if (isQueryColdLoading(employeeQuery) || employeeQuery.isPlaceholderData) return null;
    return buildAttendanceMonthSummary({
      year,
      month,
      location: employeeLocation,
      attendanceDays: days,
      leaveRequests: employeeLeaveRequests,
      allowDraft: true,
    });
  }, [
    selectedEmployeeCode,
    step,
    employeeQuery,
    year,
    month,
    employeeLocation,
    days,
    employeeLeaveRequests,
  ]);

  useEffect(() => {
    const next: Record<string, { inTime: string; outTime: string }> = {};
    for (const d of days) {
      next[d.attendanceId] = {
        inTime: d.inTime || '',
        outTime: d.outTime || '',
      };
    }
    for (const d of missingPunches) {
      if (!next[d.attendanceId]) {
        next[d.attendanceId] = {
          inTime: d.inTime || '',
          outTime: d.outTime || '',
        };
      }
    }
    setEditDrafts((prev) => {
      const merged = { ...next };
      for (const [id, draft] of Object.entries(prev)) {
        const baseline = baselineDraftsRef.current[id];
        if (
          baseline &&
          (!timesEqual(draft.inTime, baseline.inTime) || !timesEqual(draft.outTime, baseline.outTime))
        ) {
          merged[id] = draft;
        }
      }
      return merged;
    });
    baselineDraftsRef.current = next;
  }, [days, missingPunches]);

  const dirtyDayIds = useMemo(() => {
    const ids: string[] = [];
    for (const [id, draft] of Object.entries(editDrafts)) {
      const baseline = baselineDraftsRef.current[id];
      if (!baseline) {
        if (draft.inTime || draft.outTime) ids.push(id);
        continue;
      }
      if (!timesEqual(draft.inTime, baseline.inTime) || !timesEqual(draft.outTime, baseline.outTime)) {
        ids.push(id);
      }
    }
    return ids;
  }, [editDrafts]);

  const hasUnsavedChanges = dirtyDayIds.length > 0 && !isFinalized;

  const collectDayEdits = useCallback(() => {
    return dirtyDayIds.map((attendanceId) => {
      const draft = editDrafts[attendanceId];
      return {
        attendanceId,
        inTime: draft?.inTime || null,
        outTime: draft?.outTime || null,
      };
    });
  }, [dirtyDayIds, editDrafts]);

  const persistDraft = useCallback(
    async (opts?: { silent?: boolean; includeDayEdits?: boolean }) => {
      if (isFinalized || !monthData?.month) {
        if (!opts?.silent) toast.message('Import a month before saving a draft');
        return false;
      }
      const gen = ++draftSaveGenRef.current;
      setSavingDraft(true);
      if (!opts?.silent) setDraftStatus('idle');
      try {
        const result = await savePayrollAttendanceDraft({
          year,
          month,
          workflowStep: step,
          selectedEmployeeCode: selectedEmployeeCode || null,
          reviewedEmployeeCodes,
          dayEdits: opts?.includeDayEdits === false ? [] : collectDayEdits(),
        });
        // Ignore stale responses from older in-flight autosaves.
        if (gen !== draftSaveGenRef.current) return true;
        setDraftStatus('saved');
        if (!opts?.silent) toast.success('Attendance draft saved');
        if (result.updatedDays?.length) {
          const nextBaseline = { ...baselineDraftsRef.current };
          for (const d of result.updatedDays) {
            nextBaseline[d.attendanceId] = {
              inTime: d.inTime || '',
              outTime: d.outTime || '',
            };
          }
          baselineDraftsRef.current = nextBaseline;
          setEditDrafts((prev) => {
            const copy = { ...prev };
            for (const d of result.updatedDays || []) {
              copy[d.attendanceId] = {
                inTime: d.inTime || '',
                outTime: d.outTime || '',
              };
            }
            return copy;
          });
          invalidate();
          void monthQuery.refetch();
          void employeeQuery.refetch();
        } else {
          // Workflow-only save — light refresh of month header.
          void monthQuery.refetch();
        }
        return true;
      } catch (err) {
        if (gen !== draftSaveGenRef.current) return false;
        setDraftStatus('error');
        if (!opts?.silent) {
          toast.error(err instanceof Error ? err.message : 'Draft save failed');
        }
        return false;
      } finally {
        if (gen === draftSaveGenRef.current) setSavingDraft(false);
      }
    },
    [
      isFinalized,
      monthData?.month,
      year,
      month,
      step,
      selectedEmployeeCode,
      reviewedEmployeeCodes,
      collectDayEdits,
      invalidate,
      monthQuery,
      employeeQuery,
    ],
  );

  const flushAutosave = useCallback(async () => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (isFinalized || !monthData?.month) return true;
    return persistDraft({ silent: true });
  }, [isFinalized, monthData?.month, persistDraft]);

  const scheduleAutosave = useCallback(() => {
    if (isFinalized || !monthData?.month || !autosaveEnabledRef.current) return;
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      void persistDraft({ silent: true });
    }, 900);
  }, [isFinalized, monthData?.month, persistDraft]);

  /** Enable autosave after draft resume settles; stop when finalized. */
  useEffect(() => {
    autosaveEnabledRef.current = false;
    if (isFinalized || !monthData?.month) return;
    const t = setTimeout(() => {
      autosaveEnabledRef.current = true;
    }, 600);
    return () => clearTimeout(t);
  }, [monthKey, isFinalized, monthData?.month?.monthRecordId]);

  const hasMonthDraft = Boolean(monthData?.month) && !isFinalized;
  const dirtyKey = dirtyDayIds.join('|');

  /** Auto-persist workflow progress when step / employee selection changes. */
  useEffect(() => {
    if (!autosaveEnabledRef.current || !hasMonthDraft) return;
    scheduleAutosave();
  }, [step, selectedEmployeeCode, reviewedEmployeeCodes, hasMonthDraft, scheduleAutosave]);

  /** Auto-persist pending In/Out edits (debounced). */
  useEffect(() => {
    if (!autosaveEnabledRef.current || !hasMonthDraft) return;
    if (!dirtyKey) return;
    scheduleAutosave();
  }, [dirtyKey, hasMonthDraft, scheduleAutosave]);

  const requestLeaveConfirmation = useCallback(async (): Promise<boolean> => {
    if (isFinalized) return true;
    const ok = await flushAutosave();
    if (ok) return true;
    // Only prompt when the automatic flush failed and local edits remain.
    if (!hasUnsavedChanges) return true;
    setLeaveDialogOpen(true);
    return new Promise((resolve) => {
      leaveResolverRef.current = resolve;
    });
  }, [isFinalized, flushAutosave, hasUnsavedChanges]);

  useEffect(() => {
    registerAttendanceLeaveGuard(requestLeaveConfirmation);
    return () => registerAttendanceLeaveGuard(null);
  }, [requestLeaveConfirmation]);

  useEffect(() => {
    if (isFinalized) return;
    if (!hasUnsavedChanges && !savingDraft) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges, savingDraft, isFinalized]);

  const resolveLeaveDialog = async (action: 'save' | 'discard' | 'stay') => {
    const resolver = leaveResolverRef.current;
    leaveResolverRef.current = null;
    if (action === 'stay') {
      setLeaveDialogOpen(false);
      resolver?.(false);
      return;
    }
    if (action === 'discard') {
      setEditDrafts({ ...baselineDraftsRef.current });
      setLeaveDialogOpen(false);
      resolver?.(true);
      return;
    }
    const ok = await persistDraft({ silent: false });
    setLeaveDialogOpen(false);
    resolver?.(ok);
  };

  const loadingMonth = isQueryColdLoading(monthQuery);

  const isCompleteMissingPunchDraft = (draft: { inTime: string; outTime: string }) => {
    const inn = String(draft.inTime || '').trim();
    const out = String(draft.outTime || '').trim();
    if (!inn || !out) return false;
    return /^\d{2}:\d{2}$/.test(inn) && /^\d{2}:\d{2}$/.test(out);
  };

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    setSelectedUploadFileName(file.name);
    setDisplayedUploadFileName(file.name);
    setUploading(true);
    setImportErrors([]);
    setImportWarnings([]);
    try {
      const parsed = await parsePayrollAttendanceFile(file);
      const targetYear = parsed.year || year;
      const targetMonth = parsed.month || month;
      if (parsed.year && parsed.month) {
        setYear(parsed.year);
        setMonth(parsed.month);
      } else {
        toast.message('Report month not detected in file — using selected month/year');
      }

      const result = await importPayrollAttendanceMonth({
        year: targetYear,
        month: targetMonth,
        fileName: file.name,
        reportMonthLabel: parsed.reportMonthLabel,
        employees: parsed.employees.map((e) => ({
          biometricCode: e.biometricCode,
          employeeName: e.employeeName,
          days: e.days.map((d) => ({
            day: d.day,
            inTime: d.inTime,
            outTime: d.outTime,
            workDuration: d.workDuration,
            sourceStatus: d.sourceStatus,
          })),
        })),
      });

      if (!result.imported) {
        const detailErrors = result.errors || [{ message: 'Import failed' }];
        setImportErrors(detailErrors);
        setImportWarnings(result.warnings || []);
        const first = detailErrors[0]?.message;
        toast.error(
          first
            ? `Import blocked: ${first}`
            : 'Import blocked — fix mapping/validation errors and retry',
        );
        return;
      }

      setImportErrors([]);
      setImportWarnings(result.warnings || []);
      const importedCount = result.summary?.employeeCount ?? 0;
      const skipped = result.summary?.skippedEmployees ?? 0;
      toast.success(
        skipped > 0
          ? `Imported ${importedCount} employees / ${result.summary?.dayCount ?? 0} days (${skipped} skipped — see warnings)`
          : `Imported ${importedCount} employees / ${result.summary?.dayCount ?? 0} days`,
      );
      resumedMonthKeyRef.current = null;
      setReviewedEmployeeCodes([]);
      invalidate();
      void monthQuery.refetch();
      setStep((result.summary?.missingPunchCount || 0) > 0 ? 'missing' : 'review');
      setDraftStatus('saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      // Clear selection lock so a new file can be chosen; keep displayed name.
      setSelectedUploadFileName('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const saveDay = async (
    day: PayrollAttendanceDay,
    override?: {
      inTime: string;
      outTime: string;
      statusOverride?: 'Present' | 'Half Day';
    },
    options?: { silent?: boolean; skipRefresh?: boolean },
  ) => {
    const draft =
      override ||
      editDrafts[day.attendanceId] || {
        inTime: day.inTime || '',
        outTime: day.outTime || '',
      };
    setSavingId(day.attendanceId);
    try {
      await updatePayrollAttendanceDay(day.attendanceId, {
        inTime: draft.inTime || null,
        outTime: draft.outTime || null,
        ...(override?.statusOverride
          ? { statusOverride: override.statusOverride }
          : {}),
      });
      if (!options?.silent) toast.success('Attendance updated');
      baselineDraftsRef.current = {
        ...baselineDraftsRef.current,
        [day.attendanceId]: { inTime: draft.inTime || '', outTime: draft.outTime || '' },
      };
      setEditDrafts((prev) => ({
        ...prev,
        [day.attendanceId]: { inTime: draft.inTime || '', outTime: draft.outTime || '' },
      }));
      if (!options?.skipRefresh) {
        invalidate();
        void employeeQuery.refetch();
        void monthQuery.refetch();
        // Persist workflow progress after a successful day correction.
        scheduleAutosave();
      }
      return true;
    } catch (err) {
      if (!options?.silent) {
        toast.error(err instanceof Error ? err.message : 'Update failed');
      }
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const saveAllMissingPunches = async () => {
    if (isFinalized || savingAll || savingId) return;
    const ready: Array<{ day: PayrollAttendanceDay; draft: { inTime: string; outTime: string } }> =
      [];
    let incomplete = 0;
    for (const day of missingPunches) {
      const draft = editDrafts[day.attendanceId] || {
        inTime: day.inTime || '',
        outTime: day.outTime || '',
      };
      if (isCompleteMissingPunchDraft(draft)) {
        ready.push({ day, draft });
      } else {
        incomplete += 1;
      }
    }
    if (ready.length === 0) {
      toast.message(
        incomplete > 0
          ? `No complete corrections to save (${incomplete} still incomplete)`
          : 'No missing punches to save',
      );
      return;
    }

    setSavingAll(true);
    let saved = 0;
    const failures: string[] = [];
    try {
      for (const item of ready) {
        const ok = await saveDay(item.day, item.draft, { silent: true, skipRefresh: true });
        if (ok) saved += 1;
        else {
          failures.push(
            `${item.day.employeeName} (${item.day.attendanceDate})`,
          );
        }
      }
      invalidate();
      await Promise.all([monthQuery.refetch(), employeeQuery.refetch()]);
      scheduleAutosave();

      if (saved > 0 && failures.length === 0) {
        toast.success(
          incomplete > 0
            ? `Saved ${saved} correction(s); ${incomplete} still incomplete`
            : `Saved ${saved} correction(s)`,
        );
      } else if (saved > 0) {
        toast.success(
          `Saved ${saved}; ${failures.length} failed; ${incomplete} incomplete`,
        );
        toast.error(`Failed: ${failures.slice(0, 3).join('; ')}${failures.length > 3 ? '…' : ''}`);
      } else {
        toast.error('Could not save corrections');
      }
    } finally {
      setSavingAll(false);
    }
  };

  const handleFinalize = async () => {
    if (isFinalized) {
      toast.message('Month already finalized');
      return;
    }
    const flushed = await flushAutosave();
    if (!flushed && hasUnsavedChanges) {
      toast.error('Could not save the latest draft before finalizing');
      return;
    }
    setFinalizing(true);
    try {
      const result = await finalizePayrollAttendanceMonth({ year, month });
      if (result.blocked) {
        const issue = result.issues?.[0];
        toast.error(issue?.message || 'Cannot finalize — unresolved issues remain');
        setStep('missing');
        invalidate();
        return;
      }
      if (result.finalized || result.alreadyFinalized) {
        toast.success('Monthly attendance finalized');
        invalidate();
        void monthQuery.refetch();
        setStep('finalize');
        setDraftStatus('idle');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Finalize failed');
    } finally {
      setFinalizing(false);
    }
  };

  const changeMonthYear = async (next: { year: number; month: number }) => {
    if (next.year === year && next.month === month) return;
    if (hasUnsavedChanges) {
      const proceed = await requestLeaveConfirmation();
      if (!proceed) return;
    }
    resumedMonthKeyRef.current = null;
    setYear(next.year);
    setMonth(next.month);
    setStep('upload');
    setDraftStatus('idle');
  };

  const markEmployeeReviewed = (code: string) => {
    if (!code) return;
    setReviewedEmployeeCodes((prev) => (prev.includes(code) ? prev : [...prev, code]));
  };

  const stepButton = (id: Step, label: string) => (
    <Button
      type="button"
      variant={step === id ? 'default' : 'outline'}
      className={step === id ? 'bg-[#007BFF] hover:bg-[#0056b3]' : ''}
      onClick={() => {
        setStep(id);
        if (id === 'review' && selectedEmployeeCode) {
          markEmployeeReviewed(selectedEmployeeCode);
        }
      }}
    >
      {label}
    </Button>
  );

  const yearOptions = useMemo(() => {
    const y = now.getFullYear();
    return [y - 1, y, y + 1];
  }, [now]);

  return (
    <div className="space-y-4 pb-8">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="att-month">Month</Label>
          <select
            id="att-month"
            className="border-input bg-background h-9 rounded-md border px-2 text-sm"
            value={month}
            onChange={(e) => {
              void changeMonthYear({ year, month: Number(e.target.value) });
            }}
          >
            {MONTHS.map((label, idx) => (
              <option key={label} value={idx + 1}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="att-year">Year</Label>
          <select
            id="att-year"
            className="border-input bg-background h-9 rounded-md border px-2 text-sm"
            value={year}
            onChange={(e) => {
              void changeMonthYear({ year: Number(e.target.value), month });
            }}
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          {stepButton('upload', '1. Upload')}
          {stepButton('missing', '2. Missing Punches')}
          {stepButton('review', '3. Review')}
          {stepButton('finalize', '4. Finalize')}
        </div>
        {monthStatus ? (
          <Badge
            className={
              isFinalized
                ? 'border-green-200 bg-green-50 text-green-800'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }
          >
            {monthStatus}
          </Badge>
        ) : null}
        {!isFinalized && monthData?.month ? (
          <span className="text-xs text-muted-foreground">
            {savingDraft
              ? 'Saving draft…'
              : draftStatus === 'error'
                ? 'Draft save failed — will retry'
                : draftStatus === 'saved'
                  ? 'Draft saved automatically'
                  : hasUnsavedChanges
                    ? 'Saving draft…'
                    : 'Auto-saving enabled'}
          </span>
        ) : null}
      </div>

      {loadingMonth ? (
        <p className="text-sm text-muted-foreground">Loading attendance month…</p>
      ) : null}

      {importWarnings.length && step !== 'upload' ? (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <div className="mb-2 font-medium">Import notes ({importWarnings.length})</div>
          <ul className="list-disc space-y-1 pl-5 max-h-40 overflow-y-auto">
            {importWarnings.slice(0, 30).map((w, idx) => (
              <li key={`${w.message}-${idx}`}>{w.message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {step === 'upload' ? (
        <Card className="space-y-4 border-gray-200 p-4">
          <div>
            <h2 className="text-base font-semibold text-[#212529]">Upload monthly attendance</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Upload the biometric Excel (`.xls` / `.xlsx`) with Empcode blocks, IN/OUT rows, and
              Report Month. Employees are mapped by Empcode → EmployeeMaster Biometric Code, with
              unique full-name fallback when no biometric match exists.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={uploading || isFinalized || Boolean(selectedUploadFileName)}
              className="sr-only"
              aria-hidden
              tabIndex={-1}
              onChange={(e) => {
                const file = e.target.files?.[0] || null;
                if (!file) {
                  setSelectedUploadFileName('');
                  setDisplayedUploadFileName('');
                  return;
                }
                void handleUpload(file);
              }}
            />
            <Button
              type="button"
              className="bg-[#007BFF] hover:bg-[#0056b3]"
              disabled={uploading || isFinalized || Boolean(selectedUploadFileName)}
              onClick={() => {
                if (uploading || isFinalized || selectedUploadFileName) return;
                fileInputRef.current?.click();
              }}
            >
              <Upload className="mr-2 h-4 w-4" />
              {uploading ? 'Importing…' : 'Select file to import'}
            </Button>
            {displayedUploadFileName ? (
              <p
                className="min-w-0 max-w-md flex-1 truncate text-sm text-[#212529]"
                title={displayedUploadFileName}
              >
                Selected file: <span className="font-medium">{displayedUploadFileName}</span>
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">No file chosen</p>
            )}
          </div>
          {isFinalized ? (
            <p className="text-sm text-amber-800">
              This month is finalized. Re-import is blocked to protect historical attendance.
            </p>
          ) : null}
          {monthData?.month && !isFinalized ? (
            <p className="text-sm text-muted-foreground">
              A draft already exists for {monthKey}
              {monthData.month.draftSavedAt
                ? ` (last saved ${new Date(monthData.month.draftSavedAt).toLocaleString()})`
                : ''}
              . Use the step buttons above to resume without re-uploading.
            </p>
          ) : null}
          {importErrors.length ? (
            <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
              <div className="mb-2 flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4" /> Import errors
              </div>
              <ul className="list-disc space-y-1 pl-5">
                {importErrors.slice(0, 40).map((e, idx) => (
                  <li key={`${e.message}-${idx}`}>{e.message}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {importWarnings.length ? (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              <div className="mb-2 font-medium">Warnings</div>
              <ul className="list-disc space-y-1 pl-5">
                {importWarnings.slice(0, 20).map((w, idx) => (
                  <li key={`${w.message}-${idx}`}>{w.message}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>
      ) : null}

      {step === 'missing' ? (
        <Card className="space-y-3 border-gray-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[#212529]">Missing punch correction</h2>
            {missingPunches.length > 0 ? (
              <Button
                type="button"
                className="bg-[#007BFF] hover:bg-[#0056b3]"
                disabled={isFinalized || savingAll || Boolean(savingId)}
                onClick={() => {
                  void saveAllMissingPunches();
                }}
              >
                <Save className="mr-2 h-4 w-4" />
                {savingAll ? 'Saving all…' : 'Save All'}
              </Button>
            ) : null}
          </div>
          {!missingPunches.length ? (
            <p className="text-sm text-muted-foreground flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-green-600" />
              No missing In/Out punches for this month.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>In</TableHead>
                    <TableHead>Out</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {missingPunches.map((d) => {
                    const draft = editDrafts[d.attendanceId] || {
                      inTime: d.inTime || '',
                      outTime: d.outTime || '',
                    };
                    return (
                      <TableRow key={d.attendanceId}>
                        <TableCell className="text-sm">
                          {d.employeeName}
                          <div className="text-xs text-muted-foreground">{d.employeeCode}</div>
                        </TableCell>
                        <TableCell className="text-sm">{d.attendanceDate}</TableCell>
                        <TableCell>
                          <TwentyFourHourTimeInput
                            id={`miss-in-${d.attendanceId}`}
                            value={draft.inTime}
                            disabled={isFinalized || savingAll}
                            onChange={(hhmm) =>
                              setEditDrafts((prev) => ({
                                ...prev,
                                [d.attendanceId]: { ...draft, inTime: hhmm },
                              }))
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <TwentyFourHourTimeInput
                            id={`miss-out-${d.attendanceId}`}
                            value={draft.outTime}
                            disabled={isFinalized || savingAll}
                            onChange={(hhmm) =>
                              setEditDrafts((prev) => ({
                                ...prev,
                                [d.attendanceId]: { ...draft, outTime: hhmm },
                              }))
                            }
                          />
                        </TableCell>
                        <TableCell className="text-sm">{d.sourceStatus || '—'}</TableCell>
                        <TableCell>
                          <Button
                            type="button"
                            size="sm"
                            disabled={isFinalized || savingAll || savingId === d.attendanceId}
                            onClick={() => {
                              void saveDay(d, draft);
                            }}
                          >
                            <Save className="mr-1 h-3.5 w-3.5" />
                            Save
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Use the 24-hour time picker (HH:MM). Save one row at a time, or use Save All for every
            row with both In and Out filled. Progress is also saved automatically as a draft until
            the month is finalized.
          </p>
        </Card>
      ) : null}

      {step === 'review' || step === 'finalize' ? (
        <Card className="space-y-3 border-gray-200 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-semibold text-[#212529]">
              {step === 'finalize' ? 'Finalize month' : 'Employee-wise review'}
            </h2>
          </div>

          {!employees.length ? (
            <p className="text-sm text-muted-foreground">Import a month first.</p>
          ) : (
            <div className="space-y-3">
              <AttendanceMonthSummaryCards
                summary={employeeMonthSummary}
                loading={
                  Boolean(selectedEmployeeCode) &&
                  (isQueryColdLoading(employeeQuery) || employeeQuery.isPlaceholderData)
                }
                emptyHint={
                  selectedEmployeeCode
                    ? 'No attendance records are available for this employee and month yet.'
                    : 'Select an employee to view monthly attendance summaries.'
                }
              />
              <AttendanceReviewCalendar
                year={year}
                month={month}
                location={employeeLocation}
                days={days}
                loading={
                  isQueryColdLoading(employeeQuery) || employeeQuery.isPlaceholderData
                }
                mode={step === 'finalize' ? 'finalize' : 'review'}
                onViewChange={(next) => {
                  void changeMonthYear(next);
                }}
                onDayDoubleClick={
                  step === 'review' && !isFinalized
                    ? (day, dateIso) => {
                        if (!day) return;
                        const status = deriveAttendanceStatus(
                          day,
                          dateIso,
                          employeeLocation,
                        );
                        // Step 3 Review: only Less Working Hours can open status correction.
                        if (status !== 'Less Working Hours') return;
                        setEditDialogDay(day);
                        setEditDialogDate(dateIso);
                        setEditDialogLwhMode(true);
                      }
                    : undefined
                }
                trailingControls={
                  <select
                    className="border-input bg-background h-9 min-w-[14rem] rounded-md border px-2 text-sm"
                    value={selectedEmployeeCode}
                    onChange={(e) => {
                      const code = e.target.value;
                      setSelectedEmployeeCode(code);
                      markEmployeeReviewed(code);
                    }}
                    disabled={!employees.length}
                    aria-label="Employee"
                  >
                    {employees.map((e) => (
                      <option key={e.employeeCode} value={e.employeeCode}>
                        {e.employeeName} ({e.employeeCode})
                        {reviewedEmployeeCodes.includes(e.employeeCode) ? ' ✓' : ''}
                      </option>
                    ))}
                  </select>
                }
              />
            </div>
          )}

          {step === 'finalize' ? (
            <div className="space-y-3 rounded-md border border-gray-200 bg-gray-50 p-3">
              <p className="text-sm text-[#212529]">
                Finalization permanently marks this reporting-person month as complete and publishes
                attendance to My Calendar and Team Calendar. Missing punches must be resolved first.
                Unapproved-leave flags remain visible as warnings and do not block finalization.
                Draft attendance is never shown in those calendars.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  className="bg-[#007BFF] hover:bg-[#0056b3]"
                  disabled={finalizing || isFinalized || !employees.length}
                  onClick={() => void handleFinalize()}
                >
                  {isFinalized
                    ? 'Already finalized'
                    : finalizing
                      ? 'Finalizing…'
                      : 'Finalize month'}
                </Button>
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      <AttendanceDayEditDialog
        open={Boolean(editDialogDate)}
        day={editDialogDay}
        dateIso={editDialogDate || ''}
        location={employeeLocation}
        readOnly={isFinalized}
        lwhCorrection={editDialogLwhMode}
        saving={Boolean(editDialogDay && savingId === editDialogDay.attendanceId)}
        onClose={() => {
          setEditDialogDay(null);
          setEditDialogDate(null);
          setEditDialogLwhMode(false);
        }}
        onSave={(payload) => {
          if (!editDialogDay) return;
          void saveDay(editDialogDay, payload).then((ok) => {
            if (!ok) return;
            setEditDialogDay(null);
            setEditDialogDate(null);
            setEditDialogLwhMode(false);
          });
        }}
      />

      <AlertDialog
        open={leaveDialogOpen}
        onOpenChange={(open) => {
          if (!open && leaveResolverRef.current) {
            void resolveLeaveDialog('stay');
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unsaved Attendance Changes</AlertDialogTitle>
            <AlertDialogDescription>
              Automatic draft saving failed and you still have unsaved attendance edits. Save your
              progress before leaving?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              type="button"
              className="bg-[#007BFF] hover:bg-[#0056b3]"
              disabled={savingDraft}
              onClick={() => void resolveLeaveDialog('save')}
            >
              Save Draft
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void resolveLeaveDialog('discard')}
            >
              Discard Changes
            </Button>
            <Button type="button" variant="ghost" onClick={() => void resolveLeaveDialog('stay')}>
              Continue Editing
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
