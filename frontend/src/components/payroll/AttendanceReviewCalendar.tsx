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
  /** review = mostly neutral; finalize = full status colours + holiday display rules */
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
  const isReview = mode === 'review';

  const byDate = useMemo(() => {
    const map = new Map<string, PayrollAttendanceDay>();
    for (const d of days) {
      map.set(d.attendanceDate, d);
    }
    return map;
  }, [days]);

  const lateArrivalByDate = useMemo(
    () =>
      isFinalize
        ? buildLateArrivalNumberByDate(days, location)
        : new Map<string, number>(),
    [days, isFinalize, location],
  );

  const styleFor = (cell: HolidayCalendarDayCell) => {
    if (!cell.inMonth) return null;
    const style = classifyAttendanceCell(byDate.get(cell.iso), cell.iso, location);
    if (isFinalize) return style;
    // Review: only Less Working Hours gets the established visual treatment.
    if (isReview && style.status === 'Less Working Hours') return style;
    return null;
  };

  return (
    <div className="space-y-3">
      {isFinalize ? (
        <div className="att-legend" role="list" aria-label="Attendance status legend">
          {ATTENDANCE_STATUS_LEGEND.map((item) => (
            <span key={item.status} className="att-legend-item" role="listitem">
              <span className={item.symbolClass} aria-hidden />
              {item.status}
            </span>
          ))}
          <span className="att-legend-item" role="listitem">
            <span className="att-legend-late-badge" aria-hidden>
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
        getDayCellClassName={(cell) => styleFor(cell)?.cellClassName}
        getDayNumberRing={(cell) => {
          const style = styleFor(cell);
          if (!style?.encircleDate) return null;
          return style.dateNumberRing;
        }}
        getDayHeaderPresentation={
          isFinalize
            ? (cell) => {
                if (!cell.inMonth) return undefined;
                const status = deriveAttendanceStatus(
                  byDate.get(cell.iso),
                  cell.iso,
                  location,
                );
                if (
                  status === 'Approved Leave' ||
                  status === 'Unapproved Leave'
                ) {
                  return {
                    forceHolidayDateColor: true,
                    accentLabel: 'Leave',
                    // Prefer Leave over company Holiday chrome when status is full-day leave.
                    hideHolidayChrome: true,
                  };
                }
                return undefined;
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
                    className="att-late-badge"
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
            // Finalize: Holiday label already comes from the red header chrome.
            if (isFinalize) {
              if (status === 'Holiday') return null;
              return (
                <p className="text-[10px] text-muted-foreground">No record</p>
              );
            }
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

          // Step 4 Finalize: colours/rings convey status — omit the Status text line.
          // Full-day leave (approved or unapproved, single or multi-day) hides punches;
          // red Leave label is rendered in the day header.
          const isFullDayLeave =
            status === 'Approved Leave' || status === 'Unapproved Leave';
          const showPunchDetails = isFinalize
            ? Boolean(style?.showTimes) && !isFullDayLeave
            : true;

          return (
            <div className="space-y-0.5 text-[10px] leading-tight text-[#212529]">
              {showPunchDetails ? (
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
              ) : null}
              {!isFinalize ? (
                <div>
                  <span className="text-muted-foreground">Status </span>
                  <span className="font-medium">{status || '—'}</span>
                </div>
              ) : null}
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
          Double-click a Less Working Hours date to correct its status to Half Day or Present.
          Colour coding for all statuses appears in Finalize. Location rules use this
          employee&apos;s Location ({location || 'Office'}).
        </p>
      ) : null}
    </div>
  );
}
