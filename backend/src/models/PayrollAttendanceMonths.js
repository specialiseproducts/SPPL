/**
 * Payroll attendance month batch header.
 * PK: monthRecordId = managerCode#YYYY-MM
 */

import { dynamoDB, TABLES } from '../config/dynamodb.js';
import log from '../utils/logger.js';
import { ATTENDANCE_MONTH_STATUSES } from '../utils/payrollAttendance.js';

const TABLE_NAME = TABLES.PAYROLL_ATTENDANCE_MONTHS;

function isTableMissingError(err) {
  if (!err) return false;
  if (err.code === 'ResourceNotFoundException') {
    const msg = String(err.message || '');
    return !/specified index|Index not found|does not have the specified index/i.test(msg);
  }
  const msg = String(err.message || '');
  return (
    msg.includes('Requested resource not found') ||
    msg.includes('Cannot do operations on a non-existent table')
  );
}

export function toMonthDto(row) {
  if (!row || row.is_deleted) return null;
  return {
    monthRecordId: String(row.monthRecordId || '').trim(),
    managerCode: String(row.managerCode || '').trim(),
    managerName: String(row.managerName || '').trim(),
    year: Number(row.year) || 0,
    month: Number(row.month) || 0,
    monthKey: String(row.monthKey || '').trim(),
    status: String(row.status || ATTENDANCE_MONTH_STATUSES.DRAFT).trim(),
    fileName: String(row.fileName || '').trim(),
    reportMonthLabel: String(row.reportMonthLabel || '').trim(),
    importBatchId: String(row.importBatchId || '').trim(),
    employeeCount: Number(row.employeeCount) || 0,
    dayCount: Number(row.dayCount) || 0,
    missingPunchCount: Number(row.missingPunchCount) || 0,
    unmappedEmployeeCount: Number(row.unmappedEmployeeCount) || 0,
    unapprovedLeaveCount: Number(row.unapprovedLeaveCount) || 0,
    importedBy: String(row.importedBy || '').trim(),
    importedAt: row.importedAt || null,
    finalizedBy: row.finalizedBy ? String(row.finalizedBy).trim() : null,
    finalizedAt: row.finalizedAt || null,
    /** Draft workflow resume fields (Draft months only). */
    workflowStep: row.workflowStep ? String(row.workflowStep).trim() : null,
    selectedEmployeeCode: row.selectedEmployeeCode
      ? String(row.selectedEmployeeCode).trim()
      : null,
    reviewedEmployeeCodes: Array.isArray(row.reviewedEmployeeCodes)
      ? row.reviewedEmployeeCodes.map((c) => String(c || '').trim()).filter(Boolean)
      : [],
    draftSavedAt: row.draftSavedAt || null,
    draftSavedBy: row.draftSavedBy ? String(row.draftSavedBy).trim() : null,
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
  };
}

export async function getMonthRecord(monthRecordId) {
  const id = String(monthRecordId || '').trim();
  if (!id) return null;
  try {
    const result = await dynamoDB.get({ TableName: TABLE_NAME, Key: { monthRecordId: id } }).promise();
    return toMonthDto(result.Item);
  } catch (err) {
    if (isTableMissingError(err)) {
      log.warn('PayrollAttendanceMonths table missing');
      return null;
    }
    throw err;
  }
}

export async function putMonthRecord(item) {
  try {
    await dynamoDB.put({ TableName: TABLE_NAME, Item: item }).promise();
    return toMonthDto(item);
  } catch (err) {
    if (isTableMissingError(err)) {
      const missing = new Error(
        'Payroll attendance storage is not provisioned. Run: node scripts/ensure-payroll-tables.js',
      );
      missing.statusCode = 503;
      throw missing;
    }
    throw err;
  }
}

export async function updateMonthRecord(monthRecordId, patch) {
  const id = String(monthRecordId || '').trim();
  if (!id) {
    const err = new Error('monthRecordId is required');
    err.statusCode = 400;
    throw err;
  }
  const now = new Date().toISOString();
  const updates = { ...patch, updatedAt: now };
  const entries = Object.entries(updates).filter(
    ([key, value]) => key !== 'monthRecordId' && value !== undefined,
  );
  if (!entries.length) return getMonthRecord(id);

  const expressionAttributeNames = {};
  const expressionAttributeValues = {};
  const setExpressions = [];
  entries.forEach(([key, value], index) => {
    const keyToken = `#k${index}`;
    const valueToken = `:v${index}`;
    expressionAttributeNames[keyToken] = key;
    expressionAttributeValues[valueToken] = value;
    setExpressions.push(`${keyToken} = ${valueToken}`);
  });

  try {
    const result = await dynamoDB
      .update({
        TableName: TABLE_NAME,
        Key: { monthRecordId: id },
        UpdateExpression: `SET ${setExpressions.join(', ')}`,
        ExpressionAttributeNames: expressionAttributeNames,
        ExpressionAttributeValues: expressionAttributeValues,
        ReturnValues: 'ALL_NEW',
      })
      .promise();
    return toMonthDto(result.Attributes);
  } catch (err) {
    if (isTableMissingError(err)) {
      const missing = new Error(
        'Payroll attendance storage is not provisioned. Run: node scripts/ensure-payroll-tables.js',
      );
      missing.statusCode = 503;
      throw missing;
    }
    throw err;
  }
}
