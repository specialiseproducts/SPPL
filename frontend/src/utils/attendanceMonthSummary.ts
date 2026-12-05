/**
 * Monthly attendance summary for My Calendar / Team Calendar cards.
 * Uses the same status derivation as Finalize / FinalizedAttendanceDayChip.
 */

import type { PayrollAttendanceDay, PayrollLeaveRequest } from '../types/payroll';
import { isCompanyHoliday, isCompanyWorkingDay } from './companyWorkingDays';
import {
  buildLateArrivalNumberByDate,
  deriveAttendanceStatus,
} from './attendanceCalendarRules';
import { enumerateDateKeys } from './payrollLeaveDates';

export type AttendanceMonthSummary = {
  totalWorkingDays: number;
  totalPresentDays: number;
  absentFullDays: number;
  absentHalfDays: number;
  approvedLeaveFullDays: number;
  approvedLeaveHalfDays: number;
  unapprovedLeaveFullDays: number;
  unapprovedLeaveHalfDays: number;
  lateInTimeDays: number;
  lessWorkingHoursDays: number;
  totalExtraWorkingDays: number;
};

function monthDateKeys(year: number, month: number): string[] {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const keys: string[] = [];
  for (let day = 1; day <= last; day += 1) {
    keys.push(
      `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    );
  }
  return keys;
}

function isHalfDayLeaveType(leaveType?: string | null): boolean {
  return String(leaveType || '').trim() === 'half_day';
}

function leaveDatesInMonth(
  request: PayrollLeaveRequest,
  year: number,
  month: number,
): string[] {
  const start = String(request.startDate || '').slice(0, 10);
  const end = String(request.endDate || '').slice(0, 10);
  if (!start || !end) return [];
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  return enumerateDateKeys(start, end).filter((iso) => iso.startsWith(monthPrefix));
}

/**
 * Build summary for a selected employee/month from attendance + leave rows.
 * By default only Finalized days are counted (My / Team Calendar).
 * Pass `allowDraft: true` for Attendance Review/Finalize employee previews.
 */
export function buildAttendanceMonthSummary(options: {
  year: number;
  month: number;
  location?: string | null;
  attendanceDays: PayrollAttendanceDay[];
  leaveRequests: PayrollLeaveRequest[];
  /** When true, include Draft/non-finalized days (Attendance workflow). */
  allowDraft?: boolean;
}): AttendanceMonthSummary | null {
  const { year, month, location, attendanceDays, leaveRequests, allowDraft = false } = options;

  const scopedDays = (attendanceDays || []).filter((day) => {
    if (allowDraft) return Boolean(String(day.attendanceDate || '').trim());
    return String(day.monthStatus || '').trim() === 'Finalized';
  });
  if (scopedDays.length === 0) return null;

  const byDate = new Map<string, PayrollAttendanceDay>();
  for (const day of scopedDays) {
    const key = String(day.attendanceDate || '').slice(0, 10);
    if (key) byDate.set(key, day);
  }

  const dates = monthDateKeys(year, month);
  let totalWorkingDays = 0;
  let totalPresentDays = 0;
  let absentFullDays = 0;
  let absentHalfDays = 0;
  let lessWorkingHoursDays = 0;
  let totalExtraWorkingDays = 0;

  for (const iso of dates) {
    const working = isCompanyWorkingDay(iso, location);
    if (working) totalWorkingDays += 1;

    const day = byDate.get(iso);
    const status = deriveAttendanceStatus(day, iso, location);

    if (status === 'Present') totalPresentDays += 1;
    if (status === 'Extra Working') totalExtraWorkingDays += 1;
    if (status === 'Less Working Hours') lessWorkingHoursDays += 1;

    // Absent/Leave day counts from attendance classification (not holidays).
    if (working) {
      if (status === 'Approved Leave' || status === 'Unapproved Leave') {
        absentFullDays += 1;
      } else if (status === 'Half Day') {
        absentHalfDays += 1;
      }
    }
  }

  // Leave Summary from leave applications (unique dates, no double-count).
  const approvedFull = new Set<string>();
  const approvedHalf = new Set<string>();
  const unapprovedFull = new Set<string>();
  const unapprovedHalf = new Set<string>();

  for (const request of leaveRequests || []) {
    const status = String(request.status || '').trim();
    const datesInMonth = leaveDatesInMonth(request, year, month);
    if (datesInMonth.length === 0) continue;
    const half = isHalfDayLeaveType(request.leaveType);

    if (status === 'Approved') {
      for (const iso of datesInMonth) {
        // Do not count non-working holidays as leave days for the summary.
        if (isCompanyHoliday(iso, location) && !half) continue;
        if (half) approvedHalf.add(iso);
        else approvedFull.add(iso);
      }
      continue;
    }

    // Pending / Rejected (and any non-approved) → Unapproved Leaves bucket.
    if (status === 'Pending' || status === 'Rejected') {
      for (const iso of datesInMonth) {
        if (isCompanyHoliday(iso, location) && !half) continue;
        if (half) unapprovedHalf.add(iso);
        else unapprovedFull.add(iso);
      }
    }
  }

  // Attendance-derived unapproved full days without a matching leave application date.
  for (const iso of dates) {
    if (!isCompanyWorkingDay(iso, location)) continue;
    if (approvedFull.has(iso) || approvedHalf.has(iso)) continue;
    if (unapprovedFull.has(iso) || unapprovedHalf.has(iso)) continue;
    const status = deriveAttendanceStatus(byDate.get(iso), iso, location);
    if (status === 'Unapproved Leave') unapprovedFull.add(iso);
  }

  const lateInTimeDays = buildLateArrivalNumberByDate(scopedDays, location).size;

  return {
    totalWorkingDays,
    totalPresentDays,
    absentFullDays,
    absentHalfDays,
    approvedLeaveFullDays: approvedFull.size,
    approvedLeaveHalfDays: approvedHalf.size,
    unapprovedLeaveFullDays: unapprovedFull.size,
    unapprovedLeaveHalfDays: unapprovedHalf.size,
    lateInTimeDays,
    lessWorkingHoursDays,
    totalExtraWorkingDays,
  };
}
