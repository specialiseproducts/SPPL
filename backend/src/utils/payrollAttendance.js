/**
 * Payroll attendance helpers — Empcode/biometric mapping, times, durations.
 * Excel format: monthly blocks with Empcode + IN/OUT/WORK/Status rows.
 */

import { parseDateKey } from './salesQuotationDates.js';

export const ATTENDANCE_MONTH_STATUSES = Object.freeze({
  DRAFT: 'Draft',
  FINALIZED: 'Finalized',
});

export const ATTENDANCE_SOURCE_STATUSES = Object.freeze({
  PRESENT: 'P',
  WEEK_OFF: 'WO',
  HOLIDAY: 'HL',
  ABSENT: 'A',
  LEAVE: 'LV',
});

/** Strip leading zeros for biometric/Empcode comparison (00016 → 16, 0000 → 0). */
export function normalizeBiometricKey(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const stripped = raw.replace(/^0+/, '');
  return stripped || '0';
}

/**
 * Placeholder / non-identifying biometric values stored in EmployeeMaster
 * (e.g. "00", "=") must NOT be used for Empcode matching.
 */
export function isUsableBiometricCode(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return false;
  const upper = raw.toUpperCase();
  if (upper === '=' || upper === '-' || upper === 'N/A' || upper === 'NA' || upper === 'NULL') {
    return false;
  }
  const norm = normalizeBiometricKey(raw);
  // "00", "0", "000" etc. are placeholder defaults in this ERP, not real Empcodes.
  if (norm === '0') return false;
  return true;
}

/** Normalize person names for safe unique fallback matching. */
export function normalizePersonNameKey(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildMonthKey(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return '';
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function buildManagerMonthKey(managerCode, monthKey) {
  const mgr = String(managerCode || '').trim();
  const mk = String(monthKey || '').trim();
  if (!mgr || !mk) return '';
  return `${mgr}#${mk}`;
}

export function buildAttendanceId(managerCode, employeeCode, attendanceDate) {
  return `${String(managerCode || '').trim()}#${String(employeeCode || '').trim()}#${String(attendanceDate || '').trim()}`;
}

export function buildEmployeeDateKey(employeeCode, attendanceDate) {
  return `${String(employeeCode || '').trim()}#${String(attendanceDate || '').trim()}`;
}

/** Parse HH:MM or H:MM; returns null for blank / --:--. */
export function parseAttendanceTime(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === '--:--' || raw === '-' || raw.toLowerCase() === 'null') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh > 23 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** Validate user-entered time (accepts HH:MM or h:mm AM/PM). Returns 24h HH:MM or null. */
export function normalizeEditableTime(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const parsed24 = parseAttendanceTime(raw);
  if (parsed24) return parsed24;
  const ampm = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(raw);
  if (!ampm) return null;
  let hh = Number(ampm[1]);
  const mm = Number(ampm[2]);
  const mer = String(ampm[3]).toUpperCase();
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 1 || hh > 12 || mm > 59) return null;
  if (mer === 'AM') {
    if (hh === 12) hh = 0;
  } else if (hh !== 12) {
    hh += 12;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatTimeAmPm(hhmm) {
  const t = parseAttendanceTime(hhmm);
  if (!t) return '';
  const [hs, ms] = t.split(':');
  let h = Number(hs);
  const mer = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, '0')}:${ms} ${mer}`;
}

export function minutesBetweenTimes(inTime, outTime) {
  const inn = parseAttendanceTime(inTime);
  const out = parseAttendanceTime(outTime);
  if (!inn || !out) return null;
  const [ih, im] = inn.split(':').map(Number);
  const [oh, om] = out.split(':').map(Number);
  let mins = oh * 60 + om - (ih * 60 + im);
  // Overnight shift support
  if (mins < 0) mins += 24 * 60;
  return mins;
}

export function formatDurationFromMinutes(totalMinutes) {
  if (totalMinutes == null || !Number.isFinite(totalMinutes) || totalMinutes < 0) {
    return '';
  }
  const safe = Math.round(totalMinutes);
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  const hLabel = hours === 1 ? '1 Hour' : `${hours} Hours`;
  if (minutes <= 0) return hLabel;
  const mLabel = minutes === 1 ? '1 Minute' : `${minutes} Minutes`;
  if (hours <= 0) return mLabel;
  return `${hLabel} ${mLabel}`;
}

/** Parse Excel WORK cell like "08:05" or "00:00" into minutes. */
export function parseWorkDurationToMinutes(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === '--:--') return null;
  const match = /^(\d{1,3}):(\d{2})$/.exec(raw);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || mm > 59) return null;
  return hh * 60 + mm;
}

export function isMissingPunchPair(inTime, outTime) {
  const inn = parseAttendanceTime(inTime);
  const out = parseAttendanceTime(outTime);
  return Boolean((inn && !out) || (!inn && out));
}

export function isBothPunchesMissing(inTime, outTime) {
  return !parseAttendanceTime(inTime) && !parseAttendanceTime(outTime);
}

/**
 * Dates that look like leave-taken from attendance source status
 * (Absent / Leave) — used for unapproved-leave highlighting.
 */
export function isLeaveLikeSourceStatus(status) {
  const s = String(status || '').trim().toUpperCase();
  return s === ATTENDANCE_SOURCE_STATUSES.ABSENT || s === ATTENDANCE_SOURCE_STATUSES.LEAVE;
}

export function daysInMonth(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return 0;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function buildAttendanceDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return '';
  const key = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return parseDateKey(key) ? key : '';
}
