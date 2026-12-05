/**
 * Payroll Phase 2 — monthly attendance import, correction, review, finalization.
 */

import { v4 as uuidv4 } from 'uuid';
import * as EmployeeMasterModel from '../models/EmployeeMaster.js';
import * as PayrollTeamMappingsModel from '../models/PayrollTeamMappings.js';
import * as PayrollLeaveRequestsModel from '../models/PayrollLeaveRequests.js';
import * as AttendanceMonthsModel from '../models/PayrollAttendanceMonths.js';
import * as AttendanceDaysModel from '../models/PayrollAttendanceDays.js';
import { canAccessAllRecords, canManagePayrollTeamMappings } from '../utils/accessControl.js';
import { isEmployeeActiveOnDate } from '../utils/employeeActiveStatus.js';
import { todayIstDateKey } from '../utils/salesQuotationDates.js';
import {
  classifyApprovedLeaveForDate,
} from '../utils/dailyPlannerLeaveRules.js';
import {
  ATTENDANCE_MONTH_STATUSES,
  buildAttendanceDate,
  buildAttendanceId,
  buildEmployeeDateKey,
  buildManagerMonthKey,
  buildMonthKey,
  daysInMonth,
  formatDurationFromMinutes,
  formatTimeAmPm,
  isBothPunchesMissing,
  isLeaveLikeSourceStatus,
  isMissingPunchPair,
  isUsableBiometricCode,
  minutesBetweenTimes,
  normalizeBiometricKey,
  normalizeEditableTime,
  normalizePersonNameKey,
  parseAttendanceTime,
  parseWorkDurationToMinutes,
} from '../utils/payrollAttendance.js';
import { rangesOverlapMonth } from '../utils/payrollLeaveDates.js';
import { getEmployeeLocation } from '../utils/employeeLocation.js';
import log from '../utils/logger.js';

const ATTENDANCE_WORKFLOW_STEPS = new Set(['upload', 'missing', 'review', 'finalize']);

function employeeCodeOf(authUser) {
  return String(authUser?.employeeCode || authUser?.id || '').trim();
}

function employeeNameOf(authUser) {
  return String(
    authUser?.fullName || `${authUser?.firstName || ''} ${authUser?.lastName || ''}`.trim(),
  ).trim();
}

function badRequest(message, code, data) {
  const err = new Error(message);
  err.statusCode = 400;
  if (code) err.code = code;
  if (data != null) err.data = data;
  return err;
}

function forbidden(message) {
  const err = new Error(message || 'Forbidden');
  err.statusCode = 403;
  return err;
}

function assertCanUseAttendance(effectiveRole) {
  if (!canAccessAllRecords(effectiveRole)) {
    throw forbidden('Attendance is available to Payroll Admin and above');
  }
}

async function listScopedTeamEmployeeCodes(authUser, effectiveRole) {
  const managerCode = employeeCodeOf(authUser);
  if (canManagePayrollTeamMappings(effectiveRole)) {
    // Super Admin / Developer: all active Payroll mappings (any manager).
    const all = await PayrollTeamMappingsModel.listAllMappings();
    return [
      ...new Set(
        (all || [])
          .filter((m) => String(m.status || '').trim() === 'Active')
          .map((m) => String(m.employeeCode || '').trim())
          .filter(Boolean),
      ),
    ];
  }
  const team = await PayrollTeamMappingsModel.listEmployeesForManager(managerCode);
  return [
    ...new Set(
      (team || [])
        .filter((m) => String(m.status || '').trim() === 'Active')
        .map((m) => String(m.employeeCode || '').trim())
        .filter(Boolean),
    ),
  ];
}

async function assertEmployeeInScope(authUser, effectiveRole, employeeCode) {
  const code = String(employeeCode || '').trim();
  const managerCode = employeeCodeOf(authUser);
  if (code && code === managerCode) return;
  const scoped = await listScopedTeamEmployeeCodes(authUser, effectiveRole);
  if (!scoped.includes(code)) {
    throw forbidden('You can only manage attendance for employees in your Payroll team');
  }
}

/**
 * Build biometric / employeeCode / unique-name indexes for Empcode resolution.
 * Placeholder biometrics ("00", "=", blank) are excluded from biometric matching.
 */
async function buildEmployeeLookupIndex() {
  const result = await EmployeeMasterModel.getAllEmployees({ paginated: false });
  const employees = result.data || [];
  const byBiometric = new Map();
  const byCode = new Map();
  const byName = new Map(); // nameKey → entry | 'AMBIGUOUS'
  const today = todayIstDateKey();

  for (const emp of employees) {
    const employeeCode = String(emp.employeeCode || emp.employee_code || '').trim();
    if (!employeeCode) continue;
    const name =
      String(emp.name || '').trim() ||
      `${emp.firstName || emp.first_name || ''} ${emp.lastName || emp.last_name || ''}`.trim() ||
      employeeCode;
    const biometric = String(emp.biometricCode || emp.biometric_code || '').trim();
    const active = isEmployeeActiveOnDate(emp.dateOfExit || emp.date_of_exit, today);
    const entry = { employeeCode, employeeName: name, biometricCode: biometric, active, raw: emp };

    byCode.set(employeeCode.toUpperCase(), entry);
    byCode.set(normalizeBiometricKey(employeeCode), entry);

    if (isUsableBiometricCode(biometric)) {
      byBiometric.set(normalizeBiometricKey(biometric), entry);
      byBiometric.set(biometric, entry);
    }

    const nameKey = normalizePersonNameKey(name);
    if (nameKey) {
      if (!byName.has(nameKey)) byName.set(nameKey, entry);
      else byName.set(nameKey, 'AMBIGUOUS');
    }
  }
  return { byBiometric, byCode, byName, employees };
}

/**
 * Resolve Excel Empcode → EmployeeMaster.
 * Priority 1: Empcode → usable Biometric Code (exact / normalized)
 * Priority 2: unique full-name match (team-scoped first, then company-wide)
 * Never guesses on ambiguous names. Does not match Employee Code as a biometric substitute.
 */
function resolveEmployeeFromEmpcode(empcode, name, index, scopedCodes) {
  const raw = String(empcode || '').trim();
  const excelName = String(name || '').trim();
  if (!raw) return { ok: false, reason: 'missing_empcode' };
  const norm = normalizeBiometricKey(raw);

  // Priority 1 — Biometric Code only (placeholders already excluded from byBiometric).
  let match = index.byBiometric.get(raw) || index.byBiometric.get(norm) || null;
  let matchedBy = match ? 'biometric' : '';

  // Priority 2 — unique full name only when biometric match fails.
  if (!match) {
    const nameKey = normalizePersonNameKey(excelName);
    if (nameKey) {
      const scopedMatches = (index.employees || []).filter((emp) => {
        const code = String(emp.employeeCode || emp.employee_code || '').trim();
        if (!scopedCodes?.has(code)) return false;
        const empName =
          String(emp.name || '').trim() ||
          `${emp.firstName || emp.first_name || ''} ${emp.lastName || emp.last_name || ''}`.trim();
        return normalizePersonNameKey(empName) === nameKey;
      });
      if (scopedMatches.length === 1) {
        const emp = scopedMatches[0];
        match = {
          employeeCode: String(emp.employeeCode || emp.employee_code || '').trim(),
          employeeName:
            String(emp.name || '').trim() ||
            `${emp.firstName || emp.first_name || ''} ${emp.lastName || emp.last_name || ''}`.trim(),
          biometricCode: String(emp.biometricCode || emp.biometric_code || '').trim(),
          active: isEmployeeActiveOnDate(emp.dateOfExit || emp.date_of_exit, todayIstDateKey()),
        };
        matchedBy = 'unique_team_name';
      } else if (scopedMatches.length > 1) {
        return {
          ok: false,
          reason: 'ambiguous_name',
          biometricCode: raw,
          employeeName: excelName,
        };
      } else {
        const global = index.byName.get(nameKey);
        if (global && global !== 'AMBIGUOUS') {
          match = global;
          matchedBy = 'unique_global_name';
        } else if (global === 'AMBIGUOUS') {
          return {
            ok: false,
            reason: 'ambiguous_name',
            biometricCode: raw,
            employeeName: excelName,
          };
        }
      }
    }
  }

  if (!match) {
    return {
      ok: false,
      reason: 'unmapped_empcode',
      biometricCode: raw,
      employeeName: excelName,
    };
  }
  return {
    ok: true,
    biometricCode: raw,
    employeeCode: match.employeeCode,
    employeeName: match.employeeName,
    active: match.active,
    matchedBy,
  };
}

function computeWorkFields(inTime, outTime, fallbackWorkMinutes) {
  const computed = minutesBetweenTimes(inTime, outTime);
  const workMinutes = computed != null ? computed : fallbackWorkMinutes ?? null;
  return {
    workMinutes,
    workDurationLabel: formatDurationFromMinutes(workMinutes),
  };
}

async function loadApprovedLeaveByEmployee(employeeCodes, year, month) {
  const map = new Map();
  await Promise.all(
    employeeCodes.map(async (code) => {
      const all = await PayrollLeaveRequestsModel.listLeaveRequestsForEmployee(code);
      const approved = (all || []).filter((row) => {
        if (String(row.status || '').trim() !== 'Approved') return false;
        return rangesOverlapMonth(row.startDate, row.endDate, year, month);
      });
      map.set(code, approved);
    }),
  );
  return map;
}

function applyLeaveComparison(day, approvedLeaves) {
  const classified = classifyApprovedLeaveForDate(approvedLeaves || [], day.attendanceDate);
  if (classified.kind === 'full' || classified.kind === 'half') {
    return {
      leaveComparison: classified.kind === 'full' ? 'approved_full' : 'approved_half',
      approvedLeaveType: classified.request?.leaveType || null,
      approvedLeaveHalfPeriod: classified.halfPeriod || null,
    };
  }
  // Absent/Leave-like without approved leave
  if (
    isLeaveLikeSourceStatus(day.sourceStatus) ||
    (isBothPunchesMissing(day.inTime, day.outTime) &&
      !['WO', 'HL'].includes(String(day.sourceStatus || '').trim().toUpperCase()))
  ) {
    return {
      leaveComparison: 'unapproved_leave',
      approvedLeaveType: null,
      approvedLeaveHalfPeriod: null,
    };
  }
  return {
    leaveComparison: 'none',
    approvedLeaveType: null,
    approvedLeaveHalfPeriod: null,
  };
}

function enrichDayDto(day) {
  if (!day) return day;
  return {
    ...day,
    inTimeDisplay: formatTimeAmPm(day.inTime),
    outTimeDisplay: formatTimeAmPm(day.outTime),
    originalInTimeDisplay: formatTimeAmPm(day.originalInTime),
    originalOutTimeDisplay: formatTimeAmPm(day.originalOutTime),
  };
}

function summarizeDays(days) {
  const byEmployee = new Map();
  let missingPunchCount = 0;
  let unapprovedLeaveCount = 0;
  for (const d of days || []) {
    if (d.hasMissingPunch) missingPunchCount += 1;
    if (d.leaveComparison === 'unapproved_leave') unapprovedLeaveCount += 1;
    const code = d.employeeCode;
    if (!byEmployee.has(code)) {
      byEmployee.set(code, {
        employeeCode: code,
        employeeName: d.employeeName,
        biometricCode: d.biometricCode,
        dayCount: 0,
        missingPunchCount: 0,
        unapprovedLeaveCount: 0,
      });
    }
    const bucket = byEmployee.get(code);
    bucket.dayCount += 1;
    if (d.hasMissingPunch) bucket.missingPunchCount += 1;
    if (d.leaveComparison === 'unapproved_leave') bucket.unapprovedLeaveCount += 1;
  }
  return {
    employeeCount: byEmployee.size,
    dayCount: (days || []).length,
    missingPunchCount,
    unapprovedLeaveCount,
    employees: [...byEmployee.values()].sort((a, b) =>
      String(a.employeeName).localeCompare(String(b.employeeName)),
    ),
  };
}

/**
 * Import parsed Excel payload for the reporting person's team/month.
 */
export const importAttendanceMonth = async (body, authUser, effectiveRole) => {
  assertCanUseAttendance(effectiveRole);
  const managerCode = employeeCodeOf(authUser);
  if (!managerCode) throw badRequest('Employee identity is required');

  const year = Number(body?.year);
  const month = Number(body?.month);
  const monthKey = buildMonthKey(year, month);
  if (!monthKey) throw badRequest('Valid year and month are required');

  const fileName = String(body?.fileName || '').trim();
  const reportMonthLabel = String(body?.reportMonthLabel || '').trim();
  const employeesPayload = Array.isArray(body?.employees) ? body.employees : [];
  if (!employeesPayload.length) {
    throw badRequest('No employee attendance blocks found in the uploaded file');
  }

  const monthRecordId = buildManagerMonthKey(managerCode, monthKey);
  const existingMonth = await AttendanceMonthsModel.getMonthRecord(monthRecordId);
  if (
    existingMonth &&
    String(existingMonth.status || '').trim() === ATTENDANCE_MONTH_STATUSES.FINALIZED
  ) {
    throw badRequest(
      'This month is already finalized. Re-import is blocked to protect historical attendance.',
      'ATTENDANCE_MONTH_FINALIZED',
    );
  }

  const scopedCodes = new Set(await listScopedTeamEmployeeCodes(authUser, effectiveRole));
  // Reporting person may appear in the biometric file; allow importing their own attendance.
  scopedCodes.add(managerCode);
  if (!scopedCodes.size) {
    throw badRequest(
      'No active Payroll team members are mapped for your account. Assign employees in Payroll Team first.',
    );
  }

  const index = await buildEmployeeLookupIndex();
  const errors = [];
  const warnings = [];
  const mappedEmployees = [];
  const seenEmployeeCodes = new Set();

  for (const block of employeesPayload) {
    const empcode = String(block?.biometricCode || block?.empcode || '').trim();
    const excelName = String(block?.employeeName || block?.name || '').trim();
    const resolved = resolveEmployeeFromEmpcode(empcode, excelName, index, scopedCodes);
    if (!resolved.ok) {
      const reason =
        resolved.reason === 'ambiguous_name'
          ? `Empcode ${empcode || '(blank)'} (${excelName || 'unknown'}) matched multiple employees by full name — set a unique Biometric Code in User Management matching this Empcode`
          : `Empcode ${empcode || '(blank)'} (${excelName || 'unknown'}) could not be mapped. Empcode must match Biometric Code in Employee Master, or the full name must uniquely identify one employee.`;
      // Soft-skip: do not block import of other valid employees.
      warnings.push({
        type: 'unmapped_employee',
        biometricCode: empcode,
        employeeName: excelName,
        message: reason,
      });
      continue;
    }
    if (!scopedCodes.has(resolved.employeeCode)) {
      warnings.push({
        type: 'out_of_scope',
        biometricCode: empcode,
        employeeCode: resolved.employeeCode,
        employeeName: resolved.employeeName,
        message: `${resolved.employeeName} (${resolved.employeeCode}) is not in your Payroll team — skipped`,
      });
      continue;
    }
    if (seenEmployeeCodes.has(resolved.employeeCode)) {
      warnings.push({
        type: 'duplicate_employee_block',
        biometricCode: empcode,
        employeeCode: resolved.employeeCode,
        employeeName: resolved.employeeName,
        message: `${resolved.employeeName} (${resolved.employeeCode}) appeared more than once in the file — using the first mapped block`,
      });
      continue;
    }
    seenEmployeeCodes.add(resolved.employeeCode);

    if (!resolved.active) {
      warnings.push({
        type: 'exited_employee',
        biometricCode: empcode,
        employeeCode: resolved.employeeCode,
        employeeName: resolved.employeeName,
        message: `${resolved.employeeName} has an effective Date of Exit; historical import is allowed but they are inactive for new assignments`,
      });
    }
    if (resolved.matchedBy === 'unique_team_name' || resolved.matchedBy === 'unique_global_name') {
      warnings.push({
        type: 'mapped_by_name',
        biometricCode: empcode,
        employeeCode: resolved.employeeCode,
        employeeName: resolved.employeeName,
        message: `Empcode ${empcode} mapped to ${resolved.employeeName} (${resolved.employeeCode}) by unique full name because no Biometric Code matched — update Biometric Code in User Management to this Empcode`,
      });
    }

    const daysIn = daysInMonth(year, month);
    const dayRows = Array.isArray(block?.days) ? block.days : [];
    const normalizedDays = [];
    const seenDays = new Set();

    for (const dayRow of dayRows) {
      const dayNum = Number(dayRow?.day);
      if (!Number.isFinite(dayNum) || dayNum < 1 || dayNum > daysIn) {
        warnings.push({
          type: 'invalid_day',
          biometricCode: empcode,
          employeeCode: resolved.employeeCode,
          day: dayRow?.day,
          message: `Skipped invalid day ${dayRow?.day} for ${resolved.employeeName} (${monthKey})`,
        });
        continue;
      }
      if (seenDays.has(dayNum)) {
        warnings.push({
          type: 'duplicate_day',
          biometricCode: empcode,
          employeeCode: resolved.employeeCode,
          day: dayNum,
          message: `Skipped duplicate day ${dayNum} for Empcode ${empcode}`,
        });
        continue;
      }
      seenDays.add(dayNum);

      const attendanceDate = buildAttendanceDate(year, month, dayNum);
      if (!attendanceDate) {
        warnings.push({
          type: 'invalid_date',
          biometricCode: empcode,
          day: dayNum,
          message: `Skipped day ${dayNum} — could not build date`,
        });
        continue;
      }

      const rawIn = dayRow?.inTime;
      const rawOut = dayRow?.outTime;
      let inTime = null;
      let outTime = null;
      if (rawIn != null && String(rawIn).trim() && String(rawIn).trim() !== '--:--') {
        inTime = parseAttendanceTime(rawIn);
        if (!inTime) {
          warnings.push({
            type: 'invalid_in_time',
            biometricCode: empcode,
            employeeCode: resolved.employeeCode,
            date: attendanceDate,
            value: rawIn,
            message: `Skipped ${resolved.employeeName} on ${attendanceDate} — invalid In Time "${rawIn}"`,
          });
          continue;
        }
      }
      if (rawOut != null && String(rawOut).trim() && String(rawOut).trim() !== '--:--') {
        outTime = parseAttendanceTime(rawOut);
        if (!outTime) {
          warnings.push({
            type: 'invalid_out_time',
            biometricCode: empcode,
            employeeCode: resolved.employeeCode,
            date: attendanceDate,
            value: rawOut,
            message: `Skipped ${resolved.employeeName} on ${attendanceDate} — invalid Out Time "${rawOut}"`,
          });
          continue;
        }
      }

      const originalWorkMinutes = parseWorkDurationToMinutes(dayRow?.workDuration);
      const sourceStatus = String(dayRow?.sourceStatus || '').trim().toUpperCase();
      const work = computeWorkFields(inTime, outTime, originalWorkMinutes);

      normalizedDays.push({
        day: dayNum,
        attendanceDate,
        inTime,
        outTime,
        originalWorkMinutes,
        sourceStatus,
        ...work,
        hasMissingPunch: isMissingPunchPair(inTime, outTime),
      });
    }

    if (!normalizedDays.length) {
      warnings.push({
        type: 'no_valid_days',
        biometricCode: empcode,
        employeeCode: resolved.employeeCode,
        employeeName: resolved.employeeName,
        message: `${resolved.employeeName} had no valid attendance days after validation — skipped`,
      });
      continue;
    }

    mappedEmployees.push({
      ...resolved,
      days: normalizedDays,
    });
  }

  // Hard-block only when nothing can be imported.
  if (!mappedEmployees.length) {
    return {
      success: false,
      imported: false,
      monthKey,
      errors: warnings.length
        ? warnings
        : [
            {
              type: 'no_importable_employees',
              message:
                'No employees from the Excel file could be mapped to your Payroll team. Check Biometric Codes in User Management and Payroll Team assignments.',
            },
          ],
      warnings: [],
      summary: {
        parsedEmployees: employeesPayload.length,
        mappedEmployees: 0,
        skippedEmployees: warnings.filter((w) =>
          ['unmapped_employee', 'out_of_scope', 'ambiguous_name'].includes(w.type),
        ).length,
        errorCount: warnings.length,
      },
    };
  }

  const leaveMap = await loadApprovedLeaveByEmployee(
    mappedEmployees.map((e) => e.employeeCode),
    year,
    month,
  );

  // Replace prior draft rows for this manager+month (idempotent re-import).
  await AttendanceDaysModel.softDeleteDraftDaysForManagerMonth(monthRecordId);

  const importBatchId = uuidv4();
  const now = new Date().toISOString();
  const dayItems = [];

  for (const emp of mappedEmployees) {
    const approved = leaveMap.get(emp.employeeCode) || [];
    for (const day of emp.days) {
      const leaveMeta = applyLeaveComparison(
        {
          attendanceDate: day.attendanceDate,
          inTime: day.inTime,
          outTime: day.outTime,
          sourceStatus: day.sourceStatus,
        },
        approved,
      );
      dayItems.push({
        attendanceId: buildAttendanceId(managerCode, emp.employeeCode, day.attendanceDate),
        managerCode,
        managerMonthKey: monthRecordId,
        employeeCode: emp.employeeCode,
        employeeName: emp.employeeName,
        biometricCode: emp.biometricCode,
        attendanceDate: day.attendanceDate,
        monthKey,
        employeeDateKey: buildEmployeeDateKey(emp.employeeCode, day.attendanceDate),
        originalInTime: day.inTime,
        originalOutTime: day.outTime,
        originalWorkMinutes: day.originalWorkMinutes,
        originalSourceStatus: day.sourceStatus,
        inTime: day.inTime,
        outTime: day.outTime,
        workMinutes: day.workMinutes,
        workDurationLabel: day.workDurationLabel,
        sourceStatus: day.sourceStatus,
        hasMissingPunch: day.hasMissingPunch,
        isCorrected: false,
        correctedBy: null,
        correctedAt: null,
        monthStatus: ATTENDANCE_MONTH_STATUSES.DRAFT,
        importBatchId,
        ...leaveMeta,
        finalizedBy: null,
        finalizedAt: null,
        createdAt: now,
        updatedAt: now,
        is_deleted: false,
      });
    }
  }

  await AttendanceDaysModel.putDaysBatch(dayItems);
  const summaryFromItems = summarizeDays(dayItems);

  const monthItem = {
    monthRecordId,
    managerCode,
    managerName: employeeNameOf(authUser) || managerCode,
    year,
    month,
    monthKey,
    status: ATTENDANCE_MONTH_STATUSES.DRAFT,
    fileName,
    reportMonthLabel,
    importBatchId,
    employeeCount: summaryFromItems.employeeCount,
    dayCount: summaryFromItems.dayCount,
    missingPunchCount: summaryFromItems.missingPunchCount,
    unmappedEmployeeCount: warnings.filter((w) =>
      ['unmapped_employee', 'out_of_scope', 'ambiguous_name'].includes(w.type),
    ).length,
    unapprovedLeaveCount: summaryFromItems.unapprovedLeaveCount,
    importedBy: managerCode,
    importedAt: now,
    finalizedBy: null,
    finalizedAt: null,
    workflowStep: summaryFromItems.missingPunchCount > 0 ? 'missing' : 'review',
    selectedEmployeeCode: null,
    reviewedEmployeeCodes: [],
    draftSavedAt: now,
    draftSavedBy: managerCode,
    createdAt: existingMonth?.createdAt || now,
    updatedAt: now,
    is_deleted: false,
  };
  await AttendanceMonthsModel.putMonthRecord(monthItem);

  log.info('Attendance month imported', {
    monthRecordId,
    employeeCount: summaryFromItems.employeeCount,
    dayCount: summaryFromItems.dayCount,
    warningCount: warnings.length,
  });

  return {
    success: true,
    imported: true,
    month: AttendanceMonthsModel.toMonthDto(monthItem),
    summary: {
      ...summaryFromItems,
      parsedEmployees: employeesPayload.length,
      skippedEmployees: warnings.filter((w) =>
        ['unmapped_employee', 'out_of_scope', 'ambiguous_name', 'no_valid_days'].includes(w.type),
      ).length,
    },
    warnings,
    errors: [],
  };
};

export const getAttendanceMonth = async (query, authUser, effectiveRole) => {
  assertCanUseAttendance(effectiveRole);
  const managerCode = employeeCodeOf(authUser);
  const year = Number(query?.year);
  const month = Number(query?.month);
  const monthKey = buildMonthKey(year, month);
  if (!monthKey) throw badRequest('Valid year and month are required');

  const monthRecordId = buildManagerMonthKey(managerCode, monthKey);
  const monthRecord = await AttendanceMonthsModel.getMonthRecord(monthRecordId);
  const days = (await AttendanceDaysModel.listDaysForManagerMonth(monthRecordId)).map(enrichDayDto);
  const summary = summarizeDays(days);
  const missingPunches = days.filter((d) => d.hasMissingPunch);

  return {
    month: monthRecord,
    summary,
    missingPunches,
    employees: summary.employees,
  };
};

export const getAttendanceEmployeeMonth = async (
  employeeCode,
  query,
  authUser,
  effectiveRole,
) => {
  assertCanUseAttendance(effectiveRole);
  const code = String(employeeCode || '').trim();
  if (!code) throw badRequest('employeeCode is required');
  await assertEmployeeInScope(authUser, effectiveRole, code);

  const managerCode = employeeCodeOf(authUser);
  const year = Number(query?.year);
  const month = Number(query?.month);
  const monthKey = buildMonthKey(year, month);
  if (!monthKey) throw badRequest('Valid year and month are required');

  const monthRecordId = buildManagerMonthKey(managerCode, monthKey);
  const allDays = await AttendanceDaysModel.listDaysForManagerMonth(monthRecordId);
  const days = allDays
    .filter((d) => d.employeeCode === code)
    .sort((a, b) => a.attendanceDate.localeCompare(b.attendanceDate))
    .map(enrichDayDto);

  const allLeaves = await PayrollLeaveRequestsModel.listLeaveRequestsForEmployee(code);
  const monthLeaveRows = (allLeaves || []).filter((row) =>
    rangesOverlapMonth(row.startDate, row.endDate, year, month),
  );
  const approvedLeave = monthLeaveRows.filter(
    (row) => String(row.status || '').trim() === 'Approved',
  );
  const pendingLeave = monthLeaveRows.filter(
    (row) => String(row.status || '').trim() === 'Pending',
  );
  const location = await getEmployeeLocation(code);
  let employeeName = days[0]?.employeeName || '';
  if (!employeeName) {
    const emp = await EmployeeMasterModel.getEmployeeByCode(code);
    employeeName =
      String(emp?.fullName || '').trim() ||
      `${emp?.firstName || ''} ${emp?.lastName || ''}`.trim() ||
      code;
  }

  return {
    employeeCode: code,
    employeeName,
    location,
    monthKey,
    days,
    approvedLeave,
    pendingLeave,
  };
};

export const updateAttendanceDay = async (attendanceId, body, authUser, effectiveRole) => {
  assertCanUseAttendance(effectiveRole);
  const id = String(attendanceId || '').trim();
  const existing = await AttendanceDaysModel.getDayById(id);
  if (!existing) {
    const err = new Error('Attendance day not found');
    err.statusCode = 404;
    throw err;
  }

  const managerCode = employeeCodeOf(authUser);
  if (existing.managerCode !== managerCode) {
    throw forbidden('Only the reporting person who imported this month can edit it');
  }
  await assertEmployeeInScope(authUser, effectiveRole, existing.employeeCode);

  if (String(existing.monthStatus || '').trim() === ATTENDANCE_MONTH_STATUSES.FINALIZED) {
    throw badRequest('Finalized attendance cannot be edited', 'ATTENDANCE_FINALIZED');
  }

  const nextIn =
    body?.inTime === undefined ? existing.inTime : normalizeEditableTime(body.inTime);
  const nextOut =
    body?.outTime === undefined ? existing.outTime : normalizeEditableTime(body.outTime);

  if (body?.inTime !== undefined && body.inTime && !nextIn) {
    throw badRequest('Invalid In Time. Use HH:MM (24h) or h:mm AM/PM');
  }
  if (body?.outTime !== undefined && body.outTime && !nextOut) {
    throw badRequest('Invalid Out Time. Use HH:MM (24h) or h:mm AM/PM');
  }

  const ALLOWED_STATUS_OVERRIDES = new Set(['Present', 'Half Day']);
  let nextStatusOverride =
    existing.statusOverride != null && String(existing.statusOverride).trim()
      ? String(existing.statusOverride).trim()
      : null;
  if (body?.statusOverride !== undefined) {
    if (body.statusOverride === null || body.statusOverride === '') {
      nextStatusOverride = null;
    } else {
      const raw = String(body.statusOverride).trim();
      if (!ALLOWED_STATUS_OVERRIDES.has(raw)) {
        throw badRequest('statusOverride must be Present or Half Day');
      }
      nextStatusOverride = raw;
    }
  } else if (body?.inTime !== undefined || body?.outTime !== undefined) {
    // Punch-only edits clear manual Review corrections so punch rules re-apply.
    nextStatusOverride = null;
  }

  const work = computeWorkFields(nextIn, nextOut, existing.originalWorkMinutes);
  const hasMissingPunch = isMissingPunchPair(nextIn, nextOut);

  const approved = await PayrollLeaveRequestsModel.listLeaveRequestsForEmployee(
    existing.employeeCode,
  );
  const leaveMeta = applyLeaveComparison(
    {
      attendanceDate: existing.attendanceDate,
      inTime: nextIn,
      outTime: nextOut,
      sourceStatus: existing.sourceStatus,
    },
    (approved || []).filter((r) => String(r.status || '').trim() === 'Approved'),
  );

  const now = new Date().toISOString();
  const updated = await AttendanceDaysModel.updateDay(id, {
    inTime: nextIn,
    outTime: nextOut,
    workMinutes: work.workMinutes,
    workDurationLabel: work.workDurationLabel,
    hasMissingPunch,
    isCorrected: true,
    correctedBy: managerCode,
    correctedAt: now,
    statusOverride: nextStatusOverride,
    ...leaveMeta,
  });

  // Refresh month summary counts
  const monthRecordId = existing.managerMonthKey;
  const days = await AttendanceDaysModel.listDaysForManagerMonth(monthRecordId);
  const summary = summarizeDays(days);
  await AttendanceMonthsModel.updateMonthRecord(monthRecordId, {
    missingPunchCount: summary.missingPunchCount,
    unapprovedLeaveCount: summary.unapprovedLeaveCount,
    dayCount: summary.dayCount,
    employeeCount: summary.employeeCount,
  });

  return { day: enrichDayDto(updated), summary };
};

/**
 * Persist attendance draft progress for the reporting person's month.
 * Day corrections already live in PayrollAttendanceDays; this stores workflow resume
 * metadata and optionally flushes a batch of day edits in one authorized call.
 */
export const saveAttendanceDraft = async (body, authUser, effectiveRole) => {
  assertCanUseAttendance(effectiveRole);
  const managerCode = employeeCodeOf(authUser);
  const year = Number(body?.year);
  const month = Number(body?.month);
  const monthKey = buildMonthKey(year, month);
  if (!monthKey) throw badRequest('Valid year and month are required');

  const monthRecordId = buildManagerMonthKey(managerCode, monthKey);
  const monthRecord = await AttendanceMonthsModel.getMonthRecord(monthRecordId);
  if (!monthRecord) {
    throw badRequest('No imported attendance found for this month. Import first.');
  }
  if (String(monthRecord.status || '').trim() === ATTENDANCE_MONTH_STATUSES.FINALIZED) {
    throw badRequest('Finalized attendance cannot be saved as a draft', 'ATTENDANCE_FINALIZED');
  }

  const rawStep = String(body?.workflowStep || '').trim();
  const workflowStep = ATTENDANCE_WORKFLOW_STEPS.has(rawStep) ? rawStep : null;
  const selectedEmployeeCode = String(body?.selectedEmployeeCode || '').trim() || null;
  if (selectedEmployeeCode) {
    await assertEmployeeInScope(authUser, effectiveRole, selectedEmployeeCode);
  }

  let reviewedEmployeeCodes = Array.isArray(body?.reviewedEmployeeCodes)
    ? body.reviewedEmployeeCodes.map((c) => String(c || '').trim()).filter(Boolean)
    : null;
  if (reviewedEmployeeCodes) {
    reviewedEmployeeCodes = [...new Set(reviewedEmployeeCodes)];
    for (const code of reviewedEmployeeCodes) {
      await assertEmployeeInScope(authUser, effectiveRole, code);
    }
  }

  const dayEdits = Array.isArray(body?.dayEdits) ? body.dayEdits : [];
  const updatedDays = [];
  for (const edit of dayEdits) {
    const attendanceId = String(edit?.attendanceId || '').trim();
    if (!attendanceId) continue;
    const result = await updateAttendanceDay(
      attendanceId,
      { inTime: edit?.inTime, outTime: edit?.outTime },
      authUser,
      effectiveRole,
    );
    if (result?.day) updatedDays.push(result.day);
  }

  const now = new Date().toISOString();
  const patch = {
    draftSavedAt: now,
    draftSavedBy: managerCode,
  };
  if (workflowStep) patch.workflowStep = workflowStep;
  if (selectedEmployeeCode !== undefined) patch.selectedEmployeeCode = selectedEmployeeCode;
  if (reviewedEmployeeCodes) patch.reviewedEmployeeCodes = reviewedEmployeeCodes;

  const updatedMonth = await AttendanceMonthsModel.updateMonthRecord(monthRecordId, patch);
  const days = await AttendanceDaysModel.listDaysForManagerMonth(monthRecordId);
  const summary = summarizeDays(days);

  log.info('Attendance draft saved', {
    monthRecordId,
    managerCode,
    workflowStep: updatedMonth?.workflowStep,
    dayEditCount: updatedDays.length,
  });

  return {
    saved: true,
    month: updatedMonth,
    summary,
    updatedDays,
  };
};

export const finalizeAttendanceMonth = async (body, authUser, effectiveRole) => {
  assertCanUseAttendance(effectiveRole);
  const managerCode = employeeCodeOf(authUser);
  const year = Number(body?.year);
  const month = Number(body?.month);
  const monthKey = buildMonthKey(year, month);
  if (!monthKey) throw badRequest('Valid year and month are required');

  const monthRecordId = buildManagerMonthKey(managerCode, monthKey);
  const monthRecord = await AttendanceMonthsModel.getMonthRecord(monthRecordId);
  if (!monthRecord) {
    throw badRequest('No imported attendance found for this month. Import first.');
  }
  if (String(monthRecord.status || '').trim() === ATTENDANCE_MONTH_STATUSES.FINALIZED) {
    return {
      alreadyFinalized: true,
      month: monthRecord,
    };
  }

  const days = await AttendanceDaysModel.listDaysForManagerMonth(monthRecordId);
  if (!days.length) {
    throw badRequest('No attendance days to finalize');
  }

  const missingPunches = days.filter((d) => d.hasMissingPunch);
  const issues = [];
  if (missingPunches.length) {
    issues.push({
      type: 'missing_punch',
      count: missingPunches.length,
      message: `${missingPunches.length} day(s) still have missing In Time or Out Time`,
      samples: missingPunches.slice(0, 20).map((d) => ({
        employeeCode: d.employeeCode,
        employeeName: d.employeeName,
        date: d.attendanceDate,
        inTime: d.inTime,
        outTime: d.outTime,
      })),
    });
  }

  if (issues.length && !body?.force) {
    // Unapproved leave is a warning, not a hard block — missing punches block finalization.
    return {
      finalized: false,
      blocked: true,
      issues,
      warnings: {
        unapprovedLeaveCount: days.filter((d) => d.leaveComparison === 'unapproved_leave').length,
      },
      summary: summarizeDays(days),
    };
  }

  const now = new Date().toISOString();
  // Batch finalize in chunks via update (not one transaction).
  for (const day of days) {
    await AttendanceDaysModel.updateDay(day.attendanceId, {
      monthStatus: ATTENDANCE_MONTH_STATUSES.FINALIZED,
      finalizedBy: managerCode,
      finalizedAt: now,
    });
  }

  const summary = summarizeDays(days);
  const updatedMonth = await AttendanceMonthsModel.updateMonthRecord(monthRecordId, {
    status: ATTENDANCE_MONTH_STATUSES.FINALIZED,
    finalizedBy: managerCode,
    finalizedAt: now,
    missingPunchCount: summary.missingPunchCount,
    unapprovedLeaveCount: summary.unapprovedLeaveCount,
    employeeCount: summary.employeeCount,
    dayCount: summary.dayCount,
    workflowStep: 'finalize',
    draftSavedAt: null,
    draftSavedBy: null,
  });

  return {
    finalized: true,
    blocked: false,
    month: updatedMonth,
    summary,
    warnings: {
      unapprovedLeaveCount: summary.unapprovedLeaveCount,
    },
  };
};

/**
 * Finalized attendance for My Calendar / Team Calendar for one employee in a month.
 * - Self: any Payroll user may read their own Finalized days (drafts never returned).
 * - Team: reporting person (Attendance-capable roles) may read Finalized days they imported
 *   for in-scope team members; Super Admin / Developer may read any Finalized rows.
 */
export const listFinalizedAttendanceForTeamCalendar = async (
  employeeCode,
  query,
  authUser,
  effectiveRole,
) => {
  const code = String(employeeCode || '').trim();
  if (!code) throw badRequest('employeeCode is required');

  const viewerCode = employeeCodeOf(authUser);
  const isSelf = Boolean(viewerCode) && code === viewerCode;

  if (!isSelf) {
    assertCanUseAttendance(effectiveRole);
    await assertEmployeeInScope(authUser, effectiveRole, code);
  }

  const year = Number(query?.year);
  const month = Number(query?.month);
  const monthKey = buildMonthKey(year, month);
  if (!monthKey) throw badRequest('Valid year and month are required');

  const start = `${monthKey}-01`;
  const end = `${monthKey}-${String(daysInMonth(year, month)).padStart(2, '0')}`;
  const rows = await AttendanceDaysModel.listDaysForEmployeeDateRange(code, start, end);

  const finalized = rows
    .filter((d) => String(d.monthStatus || '').trim() === ATTENDANCE_MONTH_STATUSES.FINALIZED)
    .filter((d) => {
      // Employees always see their own finalized attendance (any importing manager).
      if (isSelf) return true;
      if (canManagePayrollTeamMappings(effectiveRole)) return true;
      // Reporting person: only months they imported/finalized.
      return d.managerCode === viewerCode;
    })
    .sort((a, b) => a.attendanceDate.localeCompare(b.attendanceDate))
    .map(enrichDayDto);

  return { attendanceDays: finalized };
};
