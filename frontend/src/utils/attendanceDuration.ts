/**
 * Frontend attendance duration helpers — mirrors backend payrollAttendance.js
 * (minutesBetweenTimes / formatDurationFromMinutes) so edit-modal live preview
 * matches persisted values.
 */

export function parseAttendanceTimeHhMm(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim();
  if (!raw || raw === '--:--' || raw === '-' || raw.toLowerCase() === 'null') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh > 23 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** Minutes between In/Out (supports overnight). Null if either punch missing/invalid. */
export function minutesBetweenAttendanceTimes(
  inTime: string | null | undefined,
  outTime: string | null | undefined,
): number | null {
  const inn = parseAttendanceTimeHhMm(inTime);
  const out = parseAttendanceTimeHhMm(outTime);
  if (!inn || !out) return null;
  const [ih, im] = inn.split(':').map(Number);
  const [oh, om] = out.split(':').map(Number);
  let mins = oh * 60 + om - (ih * 60 + im);
  if (mins < 0) mins += 24 * 60;
  return mins;
}

export function formatAttendanceDurationFromMinutes(totalMinutes: number | null | undefined): string {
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

export function liveAttendanceWorkDurationLabel(
  inTime: string | null | undefined,
  outTime: string | null | undefined,
): string {
  const mins = minutesBetweenAttendanceTimes(inTime, outTime);
  return formatAttendanceDurationFromMinutes(mins) || '—';
}
