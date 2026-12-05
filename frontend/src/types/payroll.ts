/** Payroll-specific team mapping (isolated from DailyPlannerTeamMapping). */
export interface PayrollTeamMapping {
  mappingId: string;
  managerCode: string;
  managerName: string;
  employeeCode: string;
  employeeName: string;
  /** Canonical EmployeeMaster location (Office | Factory) for holiday rules. */
  location?: string;
  status: string;
  createdBy: string;
  createdAt?: string;
  updatedAt?: string;
}

export type PayrollLeaveType = 'one_day' | 'multiple_day' | 'half_day';
export type PayrollHalfDayPeriod = 'first_half' | 'second_half';
export type PayrollLeaveStatus = 'Pending' | 'Approved' | 'Rejected' | string;

/** Employee leave request (My Calendar + Team Calendar approvals). */
export interface PayrollLeaveRequest {
  leaveRequestId: string;
  employeeCode: string;
  employeeName: string;
  leaveType: PayrollLeaveType | string;
  startDate: string;
  endDate: string;
  halfDayPeriod?: PayrollHalfDayPeriod | string | null;
  reason: string;
  durationDays: number;
  status: PayrollLeaveStatus;
  advanceNoticeAcknowledged?: boolean;
  createdBy: string;
  createdAt?: string;
  updatedAt?: string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  rejectedBy?: string | null;
  rejectedAt?: string | null;
  rejectionReason?: string | null;
}

export interface CreatePayrollLeaveRequestBody {
  leaveType: PayrollLeaveType;
  startDate: string;
  endDate?: string;
  halfDayPeriod?: PayrollHalfDayPeriod;
  reason: string;
  advanceNoticeAcknowledged?: boolean;
}

/** Phase 2 — monthly attendance */
export type PayrollAttendanceMonthStatus = 'Draft' | 'Finalized' | string;
export type PayrollAttendanceLeaveComparison =
  | 'none'
  | 'approved_full'
  | 'approved_half'
  | 'unapproved_leave'
  | string;

export interface PayrollAttendanceMonth {
  monthRecordId: string;
  managerCode: string;
  managerName?: string;
  year: number;
  month: number;
  monthKey: string;
  status: PayrollAttendanceMonthStatus;
  fileName?: string;
  reportMonthLabel?: string;
  importBatchId?: string;
  employeeCount?: number;
  dayCount?: number;
  missingPunchCount?: number;
  unapprovedLeaveCount?: number;
  importedBy?: string;
  importedAt?: string | null;
  finalizedBy?: string | null;
  finalizedAt?: string | null;
  workflowStep?: 'upload' | 'missing' | 'review' | 'finalize' | string | null;
  selectedEmployeeCode?: string | null;
  reviewedEmployeeCodes?: string[];
  draftSavedAt?: string | null;
  draftSavedBy?: string | null;
}

export interface PayrollAttendanceDay {
  attendanceId: string;
  managerCode: string;
  employeeCode: string;
  employeeName: string;
  biometricCode?: string;
  attendanceDate: string;
  monthKey: string;
  originalInTime?: string | null;
  originalOutTime?: string | null;
  inTime?: string | null;
  outTime?: string | null;
  inTimeDisplay?: string;
  outTimeDisplay?: string;
  workMinutes?: number | null;
  workDurationLabel?: string;
  sourceStatus?: string;
  hasMissingPunch?: boolean;
  isCorrected?: boolean;
  leaveComparison?: PayrollAttendanceLeaveComparison;
  approvedLeaveType?: string | null;
  approvedLeaveHalfPeriod?: string | null;
  /**
   * Manual Review correction: when set to Present or Half Day, overrides punch-based
   * Less Working Hours classification (does not override approved leave).
   */
  statusOverride?: 'Present' | 'Half Day' | string | null;
  monthStatus?: PayrollAttendanceMonthStatus;
}

export interface PayrollAttendanceEmployeeSummary {
  employeeCode: string;
  employeeName: string;
  biometricCode?: string;
  dayCount: number;
  missingPunchCount: number;
  unapprovedLeaveCount: number;
}
