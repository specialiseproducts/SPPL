/**
 * Cross-navigation guard for Payroll → Attendance unsaved local edits.
 * AttendanceTab registers a promise-based checker; App / Payroll call it before leaving.
 */

export type AttendanceLeaveGuard = () => Promise<boolean>;

let leaveGuard: AttendanceLeaveGuard | null = null;

export function registerAttendanceLeaveGuard(guard: AttendanceLeaveGuard | null): void {
  leaveGuard = guard;
}

/** Returns true if navigation may proceed. */
export async function confirmLeaveAttendanceIfNeeded(): Promise<boolean> {
  if (!leaveGuard) return true;
  try {
    return await leaveGuard();
  } catch {
    return false;
  }
}
