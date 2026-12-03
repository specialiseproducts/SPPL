import { useMemo, type ReactNode } from 'react';
import HolidayMonthCalendar from '../calendar/HolidayMonthCalendar';
import type { HolidayCalendarDayCell } from '../calendar/holidayMonthGrid';
import type { PayrollAttendanceDay } from '../../types/payroll';
import {
  ATTENDANCE_STATUS_LEGEND,
  buildLateArrivalNumberByDate,
  classifyAttendanceCell,
  deriveAttendanceStatus,
} from '../../utils/attendanceCalendarRules';

type Props = {
  year: number;
  month: number;
  location?: string | null;
  days: PayrollAttendanceDay[];
  loading?: boolean;
  /** review = neutral (no colour); finalize = status colours + holiday display rules */
  mode: 'review' | 'finalize';
  trailingControls?: ReactNode;
  onViewChange: (next: { year: number; month: number }) => void;
  onDayDoubleClick?: (day: PayrollAttendanceDay | null, dateIso: string) => void;
};

export default function AttendanceReviewCalendar({
  year,
  month,
  location,
  days,
  loading = false,
  mode,
  trailingControls,
  onViewChange,
  onDayDoubleClick,
}: Props) {
  const isFinalize = mode === 'finalize';

  const byDate = useMemo(() => {
    const map = new Map<string, PayrollAttendanceDay>();
    for (const d of days) {
      map.set(d.attendanceDate, d);
    }
    return map;
  }, [days]);

  const lateArrivalByDate = useMemo(
    () => (isFinalize ? buildLateArrivalNumberByDate(days) : new Map<string, number>()),
    [days, isFinalize],
  );

  const styleFor = (cell: HolidayCalendarDayCell) => {
    if (!cell.inMonth || !isFinalize) return null;
    return classifyAttendanceCell(byDate.get(cell.iso), cell.iso, location);
  };

  return (
    <div className="space-y-3">
      {isFinalize ? (
        <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-[11px] text-[#212529]">
          {ATTENDANCE_STATUS_LEGEND.map((item) =>
            item.ring ? (
              <LegendRing key={item.status} ring={item.ring} label={item.status} />
            ) : (
              <LegendSwatch
                key={item.status}
                className={item.swatchClass}
                label={item.status}
              />
            ),
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold leading-none text-white">
              #
            </span>
            Late arrival (after 10:30)
          </span>
        </div>
      ) : null}

      <HolidayMonthCalendar
        year={year}
        month={month}
        location={location}
        onViewChange={onViewChange}
        trailingControls={trailingControls}
        loading={loading}
        loadingLabel="Loading employee attendance…"
        dayCellMinHeight="8.75rem"
        suppressHolidayChrome={!isFinalize}
        getDayCellClassName={
          isFinalize ? (cell) => styleFor(cell)?.cellClassName : undefined
        }
        getDayNumberRing={
          isFinalize
            ? (cell) => {
                const style = styleFor(cell);
                if (!style?.encircleDate) return null;
                return style.dateNumberRing;
              }
            : undefined
        }
        renderDayBadge={
          isFinalize
            ? (cell) => {
                const n = lateArrivalByDate.get(cell.iso);
                if (!n) return null;
                return (
                  <span
                    className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white shadow-sm"
                    title={`Late arrival #${n}`}
                    aria-label={`Late arrival ${n}`}
                  >
                    {n}
                  </span>
                );
              }
            : undefined
        }
        onDayDoubleClick={
          onDayDoubleClick
            ? (iso, cell) => {
                if (!cell.inMonth) return;
                onDayDoubleClick(byDate.get(iso) || null, iso);
              }
            : undefined
        }
        renderDayContent={(cell) => {
          if (!cell.inMonth) return null;
          const day = byDate.get(cell.iso);
          const status = deriveAttendanceStatus(day, cell.iso, location);
          const style = isFinalize
            ? classifyAttendanceCell(day, cell.iso, location)
            : null;

          if (!day) {
            return (
              <div className="space-y-0.5 text-[10px] leading-tight text-[#212529]">
                {status === 'Holiday' ? (
                  <div className="font-medium">Holiday</div>
                ) : (
                  <p className="text-muted-foreground">No record</p>
                )}
              </div>
            );
          }

          const showTimes = isFinalize ? Boolean(style?.showTimes) : true;

          return (
            <div className="space-y-0.5 text-[10px] leading-tight text-[#212529]">
              {showTimes ? (
                <>
                  <div className="tabular-nums">
                    <span className="text-muted-foreground">In </span>
                    {day.inTime || '—'}
                  </div>
                  <div className="tabular-nums">
                    <span className="text-muted-foreground">Out </span>
                    {day.outTime || '—'}
                  </div>
                  <div className="tabular-nums font-medium">
                    {day.workDurationLabel || '—'}
                  </div>
                </>
              ) : (
                <div className="font-medium text-muted-foreground">Holiday</div>
              )}
              <div>
                <span className="text-muted-foreground">Status </span>
                <span className="font-medium">{status || '—'}</span>
              </div>
              {day.hasMissingPunch ? (
                <span className="text-orange-700 font-medium">Missing punch</span>
              ) : null}
              {!isFinalize && day.isCorrected ? (
                <span className="text-blue-700">Corrected</span>
              ) : null}
            </div>
          );
        }}
      />

      {mode === 'review' && onDayDoubleClick ? (
        <p className="text-xs text-muted-foreground">
          Double-click any date to edit In/Out times. Status is shown as text only during Review;
          colour coding appears in Finalize. Location rules use this employee&apos;s Location (
          {location || 'Office'}).
        </p>
      ) : null}
    </div>
  );
}

function LegendSwatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`inline-block h-3.5 w-3.5 shrink-0 rounded-sm ${className}`} />
      {label}
    </span>
  );
}

function LegendRing({ ring, label }: { ring: 'amber' | 'rose'; label: string }) {
  const ringClass =
    ring === 'amber'
      ? 'border-2 border-amber-500 bg-amber-50'
      : 'border-2 border-rose-500 bg-rose-50';
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full ${ringClass}`}>
        <span className="h-1.5 w-1.5 rounded-full bg-current opacity-40" />
      </span>
      {label}
    </span>
  );
}
