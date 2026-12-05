import type { PayrollAttendanceDay } from '../../types/payroll';
import {
  chipClassForAttendanceStatus,
  deriveAttendanceStatus,
  styleForAttendanceStatus,
} from '../../utils/attendanceCalendarRules';

type Props = {
  day: PayrollAttendanceDay;
  dateIso: string;
  location?: string | null;
  /** When leave chips also occupy the cell, keep attendance compact. */
  compact?: boolean;
};

/**
 * Shared finalized-attendance cell content for My Calendar and Team Calendar.
 * Draft rows must never be passed here — callers only feed Finalized API data.
 */
export default function FinalizedAttendanceDayChip({
  day,
  dateIso,
  location,
  compact = false,
}: Props) {
  const status = deriveAttendanceStatus(day, dateIso, location);
  const style = styleForAttendanceStatus(status);
  const chipClass = chipClassForAttendanceStatus(status);
  const showTimes = style.showTimes;

  return (
    <div
      className={`rounded border border-slate-200 px-1.5 py-1 text-[10px] leading-snug text-slate-800 ${chipClass}`}
      style={{ flex: compact ? '0 0 auto' : '1 1 0' }}
    >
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
            {day.workDurationLabel ||
              (day.workMinutes != null ? `${day.workMinutes} mins` : '—')}
          </div>
        </>
      ) : (
        <div className="font-medium text-muted-foreground">Holiday</div>
      )}
      <div>
        <span className="text-muted-foreground">Status </span>
        <span className="font-medium">{status || '—'}</span>
      </div>
    </div>
  );
}
