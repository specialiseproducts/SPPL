export const payrollQueryKeys = {
  all: ['payroll'] as const,
  employees: () => [...payrollQueryKeys.all, 'employees'] as const,
  mappings: () => [...payrollQueryKeys.all, 'mappings'] as const,
  myLeaveRequests: (employeeCode: string, year: number, month: number) =>
    [...payrollQueryKeys.all, 'leaveRequests', 'me', employeeCode, year, month] as const,
  pendingLeaveApprovals: () =>
    [...payrollQueryKeys.all, 'leaveRequests', 'pendingApprovals'] as const,
  teamMemberLeaveRequests: (employeeCode: string, year: number, month: number) =>
    [...payrollQueryKeys.all, 'leaveRequests', 'team', employeeCode, year, month] as const,
  attendanceMonth: (year: number, month: number) =>
    [...payrollQueryKeys.all, 'attendance', 'month', year, month] as const,
  attendanceEmployee: (employeeCode: string, year: number, month: number) =>
    [...payrollQueryKeys.all, 'attendance', 'employee', employeeCode, year, month] as const,
  finalizedAttendance: (employeeCode: string, year: number, month: number) =>
    [...payrollQueryKeys.all, 'attendance', 'finalized', employeeCode, year, month] as const,
};
