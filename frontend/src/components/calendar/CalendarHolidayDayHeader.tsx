import { cn } from '../ui/utils';

const HOLIDAY_DATE_COLOR = '#E93323';
const IN_MONTH_DATE_COLOR = '#212529';

export type DateNumberRingVariant = 'amber' | 'rose' | null;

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
};

const RING_CLASS: Record<Exclude<DateNumberRingVariant, null>, string> = {
  amber: 'border-2 border-amber-500 bg-amber-50 text-amber-900',
  rose: 'border-2 border-rose-500 bg-rose-50 text-rose-700',
};

/** Shared in-cell header for company holidays across planner calendars. */
export default function CalendarHolidayDayHeader({
  dayNumber,
  inMonth,
  isCompanyHoliday,
  holidayName = null,
  dateNumberRing = null,
}: CalendarHolidayDayHeaderProps) {
  const showHoliday = inMonth && isCompanyHoliday;
  const showDeclaredName =
    showHoliday && typeof holidayName === 'string' && holidayName.trim() !== '';

  return (
    <div className="mb-1.5 flex w-full min-w-0 flex-col items-center">
      <div
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold leading-none',
          !inMonth && 'text-muted-foreground',
          dateNumberRing ? RING_CLASS[dateNumberRing] : null,
        )}
        style={
          inMonth && !dateNumberRing
            ? { color: showHoliday ? HOLIDAY_DATE_COLOR : IN_MONTH_DATE_COLOR }
            : inMonth && dateNumberRing && showHoliday
              ? { color: HOLIDAY_DATE_COLOR }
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
