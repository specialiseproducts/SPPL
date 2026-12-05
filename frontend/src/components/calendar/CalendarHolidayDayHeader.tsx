import { cn } from '../ui/utils';

export const HOLIDAY_DATE_COLOR = '#E93323';
const IN_MONTH_DATE_COLOR = '#212529';

export type DateNumberRingVariant = 'unapproved' | 'lwh' | 'amber' | 'rose' | null;

type CalendarHolidayDayHeaderProps = {
  dayNumber: number;
  inMonth: boolean;
  isCompanyHoliday: boolean;
  /** Declared company holiday name only; omit/null for weekly holidays. */
  holidayName?: string | null;
  /**
   * Optional ring around the date number (attendance Finalize).
   * Applied on a fixed-size centered box so the day number never shifts.
   */
  dateNumberRing?: DateNumberRingVariant;
  /**
   * Force the holiday-red date number without requiring company-holiday chrome
   * (e.g. full-day leave in Attendance Finalize).
   */
  forceHolidayDateColor?: boolean;
  /**
   * Optional centered label in holiday red (same treatment as the Holiday label),
   * e.g. "Leave" for full-day leave cells.
   */
  accentLabel?: string | null;
};

const RING_CLASS: Record<Exclude<DateNumberRingVariant, null>, string> = {
  unapproved: 'att-date-ring-unapproved',
  lwh: 'att-date-ring-lwh',
  // Legacy aliases → same visual treatments
  amber: 'att-date-ring-unapproved',
  rose: 'att-date-ring-lwh',
};

/** Shared in-cell header for company holidays across planner calendars. */
export default function CalendarHolidayDayHeader({
  dayNumber,
  inMonth,
  isCompanyHoliday,
  holidayName = null,
  dateNumberRing = null,
  forceHolidayDateColor = false,
  accentLabel = null,
}: CalendarHolidayDayHeaderProps) {
  const showHoliday = inMonth && isCompanyHoliday;
  const showDeclaredName =
    showHoliday && typeof holidayName === 'string' && holidayName.trim() !== '';
  const useHolidayRed = inMonth && (forceHolidayDateColor || showHoliday);
  const showAccent =
    inMonth && typeof accentLabel === 'string' && accentLabel.trim() !== '';

  return (
    <div className="mb-1.5 flex w-full min-w-0 flex-col items-center">
      <div
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold leading-none',
          !inMonth && 'text-muted-foreground',
          dateNumberRing ? RING_CLASS[dateNumberRing] : null,
        )}
        style={
          useHolidayRed
            ? { color: HOLIDAY_DATE_COLOR }
            : inMonth && !dateNumberRing
              ? { color: IN_MONTH_DATE_COLOR }
              : undefined
        }
      >
        {dayNumber}
      </div>
      {showHoliday ? (
        <p
          className="mt-1 text-center text-[11px] font-normal leading-tight"
          style={{ color: HOLIDAY_DATE_COLOR }}
        >
          Holiday
        </p>
      ) : null}
      {showAccent ? (
        <p
          className="mt-1 text-center text-[11px] font-normal leading-tight"
          style={{ color: HOLIDAY_DATE_COLOR }}
        >
          {accentLabel}
        </p>
      ) : null}
      {showDeclaredName ? (
        <p
          className="mt-0.5 line-clamp-2 overflow-hidden text-center text-[9px] font-normal leading-tight break-words"
          style={{ color: HOLIDAY_DATE_COLOR }}
        >
          {holidayName}
        </p>
      ) : null}
    </div>
  );
}
