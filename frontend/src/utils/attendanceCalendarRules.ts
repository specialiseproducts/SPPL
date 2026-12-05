/**
 * Payroll Attendance status + Step 4 visual rules.
 * Thresholds are attendance-specific (Factory 8h, Office 8.5h).
 * Shortfall below full-day minimum (with actual work) → Less Working Hours
 * (replaces the former automatic Unexpected Half Day classification).
 */

import {
  isCompanyHoliday,
  normalizeEmployeeLocation,
  EMPLOYEE_LOCATION_FACTORY,
} from './companyWorkingDays';
import type { PayrollAttendanceDay } from '../types/payroll';
import {
  minutesBetweenAttendanceTimes,
  parseAttendanceTimeHhMm,
} from './attendanceDuration';

export const ATTENDANCE_FULL_DAY_MINUTES = {
  Factory: 8 * 60,
  Office: 8 * 60 + 30,
} as const;

export const ATTENDANCE_HALF_DAY_MINUTES = {
  Factory: 4 * 60,
  Office: 4 * 60 + 30,
} as const;

/** Late arrival: IN time strictly after 10:30 AM. */
export const LATE_ARRIVAL_THRESHOLD_MINUTES = 10 * 60 + 30;

/** Primary attendance statuses for Review/Finalize display. */
export type AttendanceStatus =
  | 'Present'
  | 'Unapproved Leave'
  | 'Approved Leave'
  | 'Half Day'
  | 'Holiday'
  | 'Less Working Hours'
  | 'Extra Working';

/** Date-number ring variants rendered by CalendarHolidayDayHeader. */
export type AttendanceDateRing = 'unapproved' | 'lwh' | null;

export type AttendanceCellStyle = {
  status: AttendanceStatus | null;
  cellClassName: string;
  /** Fixed centered ring around the date number (Finalize). */
  dateNumberRing: AttendanceDateRing;
  showTimes: boolean;
  encircleDate: boolean;
};

export function fullDayMinimumMinutes(location?: string | null): number {
  return normalizeEmployeeLocation(location) === EMPLOYEE_LOCATION_FACTORY
    ? ATTENDANCE_FULL_DAY_MINUTES.Factory
    : ATTENDANCE_FULL_DAY_MINUTES.Office;
}

export function halfDayMinimumMinutes(location?: string | null): number {
  return normalizeEmployeeLocation(location) === EMPLOYEE_LOCATION_FACTORY
    ? ATTENDANCE_HALF_DAY_MINUTES.Factory
    : ATTENDANCE_HALF_DAY_MINUTES.Office;
}

function workMinutesOf(day: PayrollAttendanceDay): number | null {
  if (day.workMinutes != null && Number.isFinite(Number(day.workMinutes))) {
    return Number(day.workMinutes);
  }
  return minutesBetweenAttendanceTimes(day.inTime, day.outTime);
}

/**
 * Derive primary attendance Status for a date.
 * Missing-punch remains a separate flag (day.hasMissingPunch), not a status.
 *
 * Non-working days use location-aware company rules only (Sunday, Office 3rd/4th
 * Saturday, declared holidays). Biometric sourceStatus "WO" is NOT treated as a
 * holiday — Excel often marks Office 1st/2nd Saturdays as WO even though they
 * are normal working days for Office employees.
 */
export function deriveAttendanceStatus(
  day: PayrollAttendanceDay | undefined,
  dateIso: string,
  location?: string | null,
): AttendanceStatus | null {
  const isHoliday = isCompanyHoliday(dateIso, location);

  if (!day) {
    return isHoliday ? 'Holiday' : null;
  }

  // Approved leave always wins over punch-based classification.
  if (day.leaveComparison === 'approved_full') return 'Approved Leave';
  if (day.leaveComparison === 'approved_half') return 'Half Day';
  if (day.leaveComparison === 'unapproved_leave') return 'Unapproved Leave';

  // Review-step manual correction (LWH → Half Day / Present) wins over punch-based status.
  const override = String(day.statusOverride || '').trim();
  if (override === 'Present' || override === 'Half Day') {
    return override;
  }

  const hasBothPunches = Boolean(day.inTime && day.outTime);
  const workMinutes = workMinutesOf(day);
  const hasActualWork = workMinutes != null && workMinutes > 0;

  // Genuine non-working day for this employee's Location.
  if (isHoliday) {
    if (hasBothPunches && hasActualWork) return 'Extra Working';
    return 'Holiday';
  }

  // Normal working day with no actual worked time → Unapproved Leave.
  // Zero duration (e.g. 00:00–00:00) must NOT be Less Working Hours.
  if (!hasActualWork) {
    return 'Unapproved Leave';
  }

  const fullMin = fullDayMinimumMinutes(location);
  if (workMinutes >= fullMin) return 'Present';

  // Actual work below location full-day minimum, without approved half-day leave.
  // Factory: >0 and <8h; Office: >0 and <8h30m (covers the former Unexpected Half Day band,
  // including >4h shortfalls called out in payroll requirements).
  return 'Less Working Hours';
}

/**
 * Step 4 Finalize visual treatment from Status.
 * cellClassName values are defined in styles/attendanceCalendar.css (compiled Tailwind
 * does not include emerald/amber/rose utilities).
 */
export function styleForAttendanceStatus(
  status: AttendanceStatus | null,
): AttendanceCellStyle {
  switch (status) {
    case 'Present':
      return {
        status,
        cellClassName: 'att-cell-present',
        dateNumberRing: null,
        showTimes: true,
        encircleDate: false,
      };
    case 'Extra Working':
      return {
        status,
        cellClassName: 'att-cell-extra-working',
        dateNumberRing: null,
        showTimes: true,
        encircleDate: false,
      };
    case 'Approved Leave':
      return {
        status,
        cellClassName: 'att-cell-approved-leave',
        dateNumberRing: null,
        showTimes: true,
        encircleDate: false,
      };
    case 'Half Day':
      return {
        status,
        cellClassName: 'att-cell-half-day',
        dateNumberRing: null,
        showTimes: true,
        encircleDate: false,
      };
    case 'Unapproved Leave':
      return {
        status,
        cellClassName: 'att-cell-unapproved-leave',
        dateNumberRing: 'unapproved',
        showTimes: true,
        encircleDate: true,
      };
    case 'Less Working Hours':
      return {
        status,
        cellClassName: 'att-cell-less-working-hours',
        dateNumberRing: 'lwh',
        showTimes: true,
        encircleDate: true,
      };
    case 'Holiday':
      return {
        status,
        cellClassName: 'att-cell-holiday',
        dateNumberRing: null,
        showTimes: false,
        encircleDate: false,
      };
    default:
      return {
        status: null,
        cellClassName: 'bg-white',
        dateNumberRing: null,
        showTimes: true,
        encircleDate: false,
      };
  }
}

/** Chip fill classes for My / Team Calendar (same palette as Finalize cells). */
export function chipClassForAttendanceStatus(status: AttendanceStatus | null): string {
  switch (status) {
    case 'Present':
      return 'att-chip-present';
    case 'Extra Working':
      return 'att-chip-extra-working';
    case 'Approved Leave':
      return 'att-chip-approved-leave';
    case 'Half Day':
      return 'att-chip-half-day';
    case 'Unapproved Leave':
      return 'att-chip-unapproved-leave';
    case 'Less Working Hours':
      return 'att-chip-less-working-hours';
    case 'Holiday':
      return 'att-chip-holiday';
    default:
      return 'bg-white';
  }
}

export function classifyAttendanceCell(
  day: PayrollAttendanceDay | undefined,
  dateIso: string,
  location?: string | null,
): AttendanceCellStyle {
  const status = deriveAttendanceStatus(day, dateIso, location);
  return styleForAttendanceStatus(status);
}

/** Minutes past midnight for a valid HH:MM punch; null if missing/invalid. */
export function attendanceInTimeMinutes(inTime?: string | null): number | null {
  const parsed = parseAttendanceTimeHhMm(inTime);
  if (!parsed) return null;
  const [hh, mm] = parsed.split(':').map(Number);
  return hh * 60 + mm;
}

/** True when IN is strictly after 10:30 AM. */
export function isLateArrivalInTime(inTime?: string | null): boolean {
  const mins = attendanceInTimeMinutes(inTime);
  if (mins == null) return false;
  return mins > LATE_ARRIVAL_THRESHOLD_MINUTES;
}

/**
 * True when a day qualifies for late-arrival counting/badge.
 * Half Day is never late arrival, even when IN is after 10:30.
 */
export function isLateArrivalDay(
  day: PayrollAttendanceDay | undefined,
  dateIso?: string,
  location?: string | null,
): boolean {
  if (!day) return false;
  const iso = String(dateIso || day.attendanceDate || '').slice(0, 10);
  if (!iso || !isLateArrivalInTime(day.inTime)) return false;
  const status = deriveAttendanceStatus(day, iso, location);
  if (status === 'Half Day') return false;
  return true;
}

/**
 * Chronological late-arrival sequence for a month: date ISO → 1-based index.
 * Recalculate whenever day punches change (corrections included).
 * Half Day dates are excluded from numbering and counts.
 */
export function buildLateArrivalNumberByDate(
  days: PayrollAttendanceDay[],
  location?: string | null,
): Map<string, number> {
  const lateDates = days
    .filter((day) => {
      const iso = String(day.attendanceDate || '').slice(0, 10);
      return iso && isLateArrivalDay(day, iso, location);
    })
    .map((day) => String(day.attendanceDate).slice(0, 10))
    .sort((a, b) => a.localeCompare(b));

  const unique: string[] = [];
  for (const iso of lateDates) {
    if (unique[unique.length - 1] !== iso) unique.push(iso);
  }

  const map = new Map<string, number>();
  unique.forEach((iso, index) => {
    map.set(iso, index + 1);
  });
  return map;
}

/** Legend markers — CSS classes from styles/attendanceCalendar.css. */
export const ATTENDANCE_STATUS_LEGEND: Array<{
  status: AttendanceStatus;
  /** Dot / ring symbol class for the legend */
  symbolClass: string;
  kind: 'dot' | 'ring';
}> = [
  { status: 'Present', symbolClass: 'att-legend-dot att-legend-dot-present', kind: 'dot' },
  { status: 'Extra Working', symbolClass: 'att-legend-dot att-legend-dot-extra', kind: 'dot' },
  {
    status: 'Approved Leave',
    symbolClass: 'att-legend-dot att-legend-dot-approved-leave',
    kind: 'dot',
  },
  { status: 'Half Day', symbolClass: 'att-legend-dot att-legend-dot-half-day', kind: 'dot' },
  {
    status: 'Unapproved Leave',
    symbolClass: 'att-legend-ring-unapproved',
    kind: 'ring',
  },
  {
    status: 'Less Working Hours',
    symbolClass: 'att-legend-ring-lwh',
    kind: 'ring',
  },
  { status: 'Holiday', symbolClass: 'att-legend-dot att-legend-dot-holiday', kind: 'dot' },
];
