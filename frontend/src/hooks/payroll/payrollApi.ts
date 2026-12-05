import { apiFetch } from '../../services/api';
import type {
  CreatePayrollLeaveRequestBody,
  PayrollAttendanceDay,
  PayrollAttendanceEmployeeSummary,
  PayrollAttendanceMonth,
  PayrollLeaveRequest,
  PayrollTeamMapping,
} from '../../types/payroll';
import type { EmployeeListDto } from '../../types/employeeListDto';
import type { UserMaster } from '../../types/userMaster';
import { mapApiEmployee } from '../../utils/mapApiEmployee';
import { fetchPaginatedList } from '../../utils/paginatedFetch';

/** Loads all employee pages via payroll-scoped directory (not User Management). */
export async function fetchPayrollEmployeesList(): Promise<UserMaster[]> {
  const all: UserMaster[] = [];
  let cursor: string | undefined;
  do {
    const page = await fetchPaginatedList<EmployeeListDto>('/api/payroll/employees', cursor);
    all.push(...page.data.map((emp) => mapApiEmployee(emp)));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return all;
}

export async function fetchPayrollTeamMappings(): Promise<PayrollTeamMapping[]> {
  const res = (await apiFetch('/api/payroll/team-mappings')) as {
    data?: { mappings?: PayrollTeamMapping[] };
  };
  return res?.data?.mappings ?? [];
}

export async function assignPayrollTeamMapping(body: {
  managerCode: string;
  managerName: string;
  employeeCode: string;
  employeeName: string;
}): Promise<PayrollTeamMapping> {
  const res = (await apiFetch('/api/payroll/team-mappings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })) as { data?: { mapping?: PayrollTeamMapping } };
  if (!res?.data?.mapping) throw new Error('Assign failed');
  return res.data.mapping;
}

export async function removePayrollTeamMapping(mappingId: string): Promise<void> {
  await apiFetch(`/api/payroll/team-mappings/${encodeURIComponent(mappingId)}`, {
    method: 'DELETE',
  });
}

export async function transferPayrollTeamMapping(
  mappingId: string,
  managerCode: string,
  managerName: string,
): Promise<PayrollTeamMapping> {
  const res = (await apiFetch(
    `/api/payroll/team-mappings/${encodeURIComponent(mappingId)}/transfer`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ managerCode, managerName }),
    },
  )) as { data?: { mapping?: PayrollTeamMapping } };
  if (!res?.data?.mapping) throw new Error('Transfer failed');
  return res.data.mapping;
}

export async function fetchMyLeaveRequests(params: {
  year: number;
  month: number;
}): Promise<PayrollLeaveRequest[]> {
  const qs = new URLSearchParams({
    year: String(params.year),
    month: String(params.month),
  });
  const res = (await apiFetch(`/api/payroll/leave-requests/me?${qs.toString()}`)) as {
    data?: { leaveRequests?: PayrollLeaveRequest[] };
  };
  return res?.data?.leaveRequests ?? [];
}

export async function createPayrollLeaveRequest(
  body: CreatePayrollLeaveRequestBody,
): Promise<PayrollLeaveRequest> {
  const res = (await apiFetch('/api/payroll/leave-requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })) as { data?: { leaveRequest?: PayrollLeaveRequest } };
  if (!res?.data?.leaveRequest) throw new Error('Leave request failed');
  return res.data.leaveRequest;
}

export async function updatePayrollLeaveRequest(
  leaveRequestId: string,
  body: CreatePayrollLeaveRequestBody,
): Promise<PayrollLeaveRequest> {
  const res = (await apiFetch(
    `/api/payroll/leave-requests/${encodeURIComponent(leaveRequestId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  )) as { data?: { leaveRequest?: PayrollLeaveRequest } };
  if (!res?.data?.leaveRequest) throw new Error('Leave update failed');
  return res.data.leaveRequest;
}

export async function deletePayrollLeaveRequest(leaveRequestId: string): Promise<void> {
  await apiFetch(`/api/payroll/leave-requests/${encodeURIComponent(leaveRequestId)}`, {
    method: 'DELETE',
  });
}

export async function fetchPendingLeaveApprovals(): Promise<PayrollLeaveRequest[]> {
  const res = (await apiFetch('/api/payroll/leave-requests/pending-approvals')) as {
    data?: { leaveRequests?: PayrollLeaveRequest[] };
  };
  return res?.data?.leaveRequests ?? [];
}

export async function fetchTeamMemberLeaveRequests(params: {
  employeeCode: string;
  year: number;
  month: number;
}): Promise<PayrollLeaveRequest[]> {
  const qs = new URLSearchParams({
    year: String(params.year),
    month: String(params.month),
  });
  const res = (await apiFetch(
    `/api/payroll/leave-requests/team/${encodeURIComponent(params.employeeCode)}?${qs.toString()}`,
  )) as { data?: { leaveRequests?: PayrollLeaveRequest[] } };
  return res?.data?.leaveRequests ?? [];
}

export async function approvePayrollLeaveRequest(
  leaveRequestId: string,
): Promise<PayrollLeaveRequest> {
  const res = (await apiFetch(
    `/api/payroll/leave-requests/${encodeURIComponent(leaveRequestId)}/approve`,
    { method: 'POST' },
  )) as { data?: { leaveRequest?: PayrollLeaveRequest } };
  if (!res?.data?.leaveRequest) throw new Error('Leave approval failed');
  return res.data.leaveRequest;
}

export async function rejectPayrollLeaveRequest(
  leaveRequestId: string,
  reason: string,
): Promise<PayrollLeaveRequest> {
  const res = (await apiFetch(
    `/api/payroll/leave-requests/${encodeURIComponent(leaveRequestId)}/reject`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    },
  )) as { data?: { leaveRequest?: PayrollLeaveRequest } };
  if (!res?.data?.leaveRequest) throw new Error('Leave rejection failed');
  return res.data.leaveRequest;
}

export async function importPayrollAttendanceMonth(body: {
  year: number;
  month: number;
  fileName: string;
  reportMonthLabel?: string;
  employees: Array<{
    biometricCode: string;
    employeeName: string;
    days: Array<{
      day: number;
      inTime: string | null;
      outTime: string | null;
      workDuration?: string | null;
      sourceStatus?: string;
    }>;
  }>;
}): Promise<{
  imported: boolean;
  success: boolean;
  month?: PayrollAttendanceMonth;
  summary?: {
    employeeCount: number;
    dayCount: number;
    missingPunchCount: number;
    unapprovedLeaveCount: number;
    employees: PayrollAttendanceEmployeeSummary[];
    skippedEmployees?: number;
    parsedEmployees?: number;
  };
  errors?: Array<{ type: string; message: string; biometricCode?: string; employeeCode?: string }>;
  warnings?: Array<{ type: string; message: string }>;
}> {
  const res = (await apiFetch('/api/payroll/attendance/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })) as { data?: any; message?: string };
  return res?.data ?? { imported: false, success: false };
}

export async function fetchAttendanceMonth(params: {
  year: number;
  month: number;
}): Promise<{
  month: PayrollAttendanceMonth | null;
  summary: {
    employeeCount: number;
    dayCount: number;
    missingPunchCount: number;
    unapprovedLeaveCount: number;
    employees: PayrollAttendanceEmployeeSummary[];
  };
  missingPunches: PayrollAttendanceDay[];
  employees: PayrollAttendanceEmployeeSummary[];
}> {
  const qs = new URLSearchParams({
    year: String(params.year),
    month: String(params.month),
  });
  const res = (await apiFetch(`/api/payroll/attendance/month?${qs.toString()}`)) as {
    data?: any;
  };
  return {
    month: res?.data?.month ?? null,
    summary: res?.data?.summary ?? {
      employeeCount: 0,
      dayCount: 0,
      missingPunchCount: 0,
      unapprovedLeaveCount: 0,
      employees: [],
    },
    missingPunches: res?.data?.missingPunches ?? [],
    employees: res?.data?.employees ?? [],
  };
}

export async function fetchAttendanceEmployeeMonth(params: {
  employeeCode: string;
  year: number;
  month: number;
}): Promise<{
  employeeCode: string;
  employeeName: string;
  location?: string | null;
  monthKey: string;
  days: PayrollAttendanceDay[];
  approvedLeave: PayrollLeaveRequest[];
  pendingLeave: PayrollLeaveRequest[];
}> {
  const qs = new URLSearchParams({
    year: String(params.year),
    month: String(params.month),
  });
  const res = (await apiFetch(
    `/api/payroll/attendance/month/${encodeURIComponent(params.employeeCode)}?${qs.toString()}`,
  )) as { data?: any };
  return {
    employeeCode: res?.data?.employeeCode ?? params.employeeCode,
    employeeName: res?.data?.employeeName ?? params.employeeCode,
    location: res?.data?.location ?? null,
    monthKey: res?.data?.monthKey ?? '',
    days: res?.data?.days ?? [],
    approvedLeave: res?.data?.approvedLeave ?? [],
    pendingLeave: res?.data?.pendingLeave ?? [],
  };
}

export async function updatePayrollAttendanceDay(
  attendanceId: string,
  body: {
    inTime?: string | null;
    outTime?: string | null;
    statusOverride?: 'Present' | 'Half Day' | null;
  },
): Promise<{ day: PayrollAttendanceDay }> {
  const res = (await apiFetch(
    `/api/payroll/attendance/days/${encodeURIComponent(attendanceId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  )) as { data?: { day?: PayrollAttendanceDay } };
  if (!res?.data?.day) throw new Error('Attendance update failed');
  return { day: res.data.day };
}

export async function savePayrollAttendanceDraft(body: {
  year: number;
  month: number;
  workflowStep?: string;
  selectedEmployeeCode?: string | null;
  reviewedEmployeeCodes?: string[];
  dayEdits?: Array<{ attendanceId: string; inTime?: string | null; outTime?: string | null }>;
}): Promise<{
  saved?: boolean;
  month?: PayrollAttendanceMonth;
  summary?: any;
  updatedDays?: PayrollAttendanceDay[];
}> {
  const res = (await apiFetch('/api/payroll/attendance/draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })) as { data?: any };
  return res?.data ?? {};
}

export async function finalizePayrollAttendanceMonth(body: {
  year: number;
  month: number;
}): Promise<{
  finalized?: boolean;
  blocked?: boolean;
  alreadyFinalized?: boolean;
  issues?: Array<{ type: string; message: string; count?: number; samples?: any[] }>;
  month?: PayrollAttendanceMonth;
  summary?: any;
  warnings?: any;
}> {
  const res = (await apiFetch('/api/payroll/attendance/finalize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })) as { data?: any };
  return res?.data ?? {};
}

export async function fetchFinalizedAttendanceForCalendar(params: {
  employeeCode: string;
  year: number;
  month: number;
}): Promise<PayrollAttendanceDay[]> {
  const qs = new URLSearchParams({
    year: String(params.year),
    month: String(params.month),
  });
  const res = (await apiFetch(
    `/api/payroll/attendance/finalized/${encodeURIComponent(params.employeeCode)}?${qs.toString()}`,
  )) as { data?: { attendanceDays?: PayrollAttendanceDay[] } };
  return res?.data?.attendanceDays ?? [];
}
