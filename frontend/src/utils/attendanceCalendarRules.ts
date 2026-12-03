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

export type AttendanceDateRing = 'amber' | 'rose' | null;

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

/** Step 4 Finalize visual treatment from Status. */
export function styleForAttendanceStatus(
  status: AttendanceStatus | null,
): AttendanceCellStyle {
  switch (status) {
    case 'Present':
      return {
        status,
        cellClassName: 'bg-emerald-50',
        dateNumberRing: null,
        showTimes: true,
        encircleDate: false,
      };
    case 'Extra Working':
      return {
        status,
        cellClassName: 'bg-emerald-200',
        dateNumberRing: null,
        showTimes: true,
        encircleDate: false,
      };
    case 'Approved Leave':
      return {
        status,
        cellClassName: 'bg-red-50',
        dateNumberRing: null,
        showTimes: true,
        encircleDate: false,
      };
    case 'Half Day':
      return {
        status,
        cellClassName: 'bg-orange-50',
        dateNumberRing: null,
        showTimes: true,
        encircleDate: false,
      };
    case 'Unapproved Leave':
      return {
        status,
        cellClassName: 'bg-amber-50',
        dateNumberRing: 'amber',
        showTimes: true,
        encircleDate: true,
      };
    case 'Less Working Hours':
      return {
        status,
        cellClassName: 'bg-rose-50',
        dateNumberRing: 'rose',
        showTimes: true,
        encircleDate: true,
      };
    case 'Holiday':
      return {
        status,
        cellClassName: 'bg-gray-50',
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
 * Chronological late-arrival sequence for a month: date ISO → 1-based index.
 * Recalculate whenever day punches change (corrections included).
 */
export function buildLateArrivalNumberByDate(
  days: PayrollAttendanceDay[],
): Map<string, number> {
  const lateDates = days
    .filter((day) => {
      const iso = String(day.attendanceDate || '').slice(0, 10);
      return iso && isLateArrivalInTime(day.inTime);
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

/** Legend markers must mirror cellClassName / dateNumberRing used on the calendar. */
export const ATTENDANCE_STATUS_LEGEND: Array<{
  status: AttendanceStatus;
  /** Filled swatch matching cell background */
  swatchClass: string;
  /** Optional date-number ring matching Finalize encircle */
  ring?: 'amber' | 'rose';
}> = [
  { status: 'Present', swatchClass: 'bg-emerald-50 border-2 border-emerald-400' },
  { status: 'Extra Working', swatchClass: 'bg-emerald-200 border-2 border-emerald-500' },
  { status: 'Approved Leave', swatchClass: 'bg-red-50 border-2 border-red-400' },
  { status: 'Half Day', swatchClass: 'bg-orange-50 border-2 border-orange-400' },
  {
    status: 'Unapproved Leave',
    swatchClass: 'bg-amber-50 border-2 border-amber-500',
    ring: 'amber',
  },
  {
    status: 'Less Working Hours',
    swatchClass: 'bg-rose-50 border-2 border-rose-500',
    ring: 'rose',
  },
  { status: 'Holiday', swatchClass: 'bg-gray-50 border-2 border-gray-400' },
];
