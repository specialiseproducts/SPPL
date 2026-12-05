/**
 * Payroll attendance day rows.
 * PK: attendanceId = managerCode#employeeCode#YYYY-MM-DD
 * GSI_EmployeeDate: employeeCode + attendanceDate
 * GSI_ManagerMonth: managerMonthKey + employeeDateKey
 */

import { dynamoDB, TABLES } from '../config/dynamodb.js';
import { GSI_NAMES } from '../config/dynamodbIndexes.js';
import { isGsiMissingError, warnGsiFallback } from '../utils/dynamoGsi.js';
import { queryAllPages } from '../utils/dynamoPagination.js';
import log from '../utils/logger.js';
import { ATTENDANCE_MONTH_STATUSES } from '../utils/payrollAttendance.js';

const TABLE_NAME = TABLES.PAYROLL_ATTENDANCE_DAYS;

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

export function toDayDto(row) {
  if (!row || row.is_deleted) return null;
  return {
    attendanceId: String(row.attendanceId || '').trim(),
    managerCode: String(row.managerCode || '').trim(),
    managerMonthKey: String(row.managerMonthKey || '').trim(),
    employeeCode: String(row.employeeCode || '').trim(),
    employeeName: String(row.employeeName || '').trim(),
    biometricCode: String(row.biometricCode || '').trim(),
    attendanceDate: String(row.attendanceDate || '').trim(),
    monthKey: String(row.monthKey || '').trim(),
    employeeDateKey: String(row.employeeDateKey || '').trim(),
    originalInTime: row.originalInTime || null,
    originalOutTime: row.originalOutTime || null,
    originalWorkMinutes: row.originalWorkMinutes ?? null,
    originalSourceStatus: String(row.originalSourceStatus || '').trim(),
    inTime: row.inTime || null,
    outTime: row.outTime || null,
    workMinutes: row.workMinutes ?? null,
    workDurationLabel: String(row.workDurationLabel || '').trim(),
    sourceStatus: String(row.sourceStatus || '').trim(),
    hasMissingPunch: Boolean(row.hasMissingPunch),
    isCorrected: Boolean(row.isCorrected),
    correctedBy: row.correctedBy ? String(row.correctedBy).trim() : null,
    correctedAt: row.correctedAt || null,
    monthStatus: String(row.monthStatus || ATTENDANCE_MONTH_STATUSES.DRAFT).trim(),
    importBatchId: String(row.importBatchId || '').trim(),
    leaveComparison: String(row.leaveComparison || 'none').trim(),
    approvedLeaveType: row.approvedLeaveType || null,
    approvedLeaveHalfPeriod: row.approvedLeaveHalfPeriod || null,
    statusOverride: row.statusOverride
      ? String(row.statusOverride).trim()
      : null,
    finalizedBy: row.finalizedBy ? String(row.finalizedBy).trim() : null,
    finalizedAt: row.finalizedAt || null,
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
  };
}

export async function getDayById(attendanceId) {
  const id = String(attendanceId || '').trim();
  if (!id) return null;
  try {
    const result = await dynamoDB.get({ TableName: TABLE_NAME, Key: { attendanceId: id } }).promise();
    return toDayDto(result.Item);
  } catch (err) {
    if (isTableMissingError(err)) return null;
    throw err;
  }
}

export async function putDay(item) {
  try {
    await dynamoDB.put({ TableName: TABLE_NAME, Item: item }).promise();
    return toDayDto(item);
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

/** Batch write in chunks of 25. */
export async function putDaysBatch(items) {
  const rows = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!rows.length) return { written: 0 };
  let written = 0;
  for (let i = 0; i < rows.length; i += 25) {
    const chunk = rows.slice(i, i + 25);
    const params = {
      RequestItems: {
        [TABLE_NAME]: chunk.map((Item) => ({ PutRequest: { Item } })),
      },
    };
    try {
      let result = await dynamoDB.batchWrite(params).promise();
      let unprocessed = result.UnprocessedItems?.[TABLE_NAME] || [];
      let attempts = 0;
      while (unprocessed.length && attempts < 5) {
        await new Promise((r) => setTimeout(r, 100 * (attempts + 1)));
        result = await dynamoDB
          .batchWrite({ RequestItems: { [TABLE_NAME]: unprocessed } })
          .promise();
        unprocessed = result.UnprocessedItems?.[TABLE_NAME] || [];
        attempts += 1;
      }
      if (unprocessed.length) {
        const err = new Error('Failed to write all attendance day rows');
        err.statusCode = 500;
        throw err;
      }
      written += chunk.length;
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
  return { written };
}

export async function updateDay(attendanceId, patch) {
  const id = String(attendanceId || '').trim();
  if (!id) {
    const err = new Error('attendanceId is required');
    err.statusCode = 400;
    throw err;
  }
  const now = new Date().toISOString();
  const updates = { ...patch, updatedAt: now };
  const entries = Object.entries(updates).filter(
    ([key, value]) => key !== 'attendanceId' && value !== undefined,
  );
  if (!entries.length) return getDayById(id);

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
        Key: { attendanceId: id },
        UpdateExpression: `SET ${setExpressions.join(', ')}`,
        ExpressionAttributeNames: expressionAttributeNames,
        ExpressionAttributeValues: expressionAttributeValues,
        ReturnValues: 'ALL_NEW',
      })
      .promise();
    return toDayDto(result.Attributes);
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

async function scanManagerMonthFallback(managerMonthKey) {
  let items = [];
  let lastKey;
  do {
    const params = {
      TableName: TABLE_NAME,
      FilterExpression:
        'managerMonthKey = :mm AND (attribute_not_exists(is_deleted) OR is_deleted = :f)',
      ExpressionAttributeValues: { ':mm': managerMonthKey, ':f': false },
      ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
    };
    const result = await dynamoDB.scan(params).promise();
    items = items.concat(result.Items || []);
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return items.map(toDayDto).filter(Boolean);
}

export async function listDaysForManagerMonth(managerMonthKey) {
  const key = String(managerMonthKey || '').trim();
  if (!key) return [];
  try {
    try {
      const rows = await queryAllPages(dynamoDB, {
        TableName: TABLE_NAME,
        IndexName: GSI_NAMES.PAYROLL_ATTENDANCE_MANAGER_MONTH,
        KeyConditionExpression: 'managerMonthKey = :mm',
        FilterExpression: 'attribute_not_exists(is_deleted) OR is_deleted = :f',
        ExpressionAttributeValues: { ':mm': key, ':f': false },
      });
      return rows.map(toDayDto).filter(Boolean);
    } catch (err) {
      if (!isGsiMissingError(err)) throw err;
      warnGsiFallback('PayrollAttendanceDays.listDaysForManagerMonth', err);
      return scanManagerMonthFallback(key);
    }
  } catch (err) {
    if (isTableMissingError(err)) {
      log.warn('PayrollAttendanceDays table missing');
      return [];
    }
    throw err;
  }
}

export async function listDaysForEmployeeDateRange(employeeCode, startDate, endDate) {
  const code = String(employeeCode || '').trim();
  if (!code) return [];
  const start = String(startDate || '').trim();
  const end = String(endDate || '').trim();
  try {
    try {
      const values = { ':emp': code, ':f': false };
      let keyCond = 'employeeCode = :emp';
      if (start && end) {
        keyCond += ' AND attendanceDate BETWEEN :start AND :end';
        values[':start'] = start;
        values[':end'] = end;
      }
      const rows = await queryAllPages(dynamoDB, {
        TableName: TABLE_NAME,
        IndexName: GSI_NAMES.PAYROLL_ATTENDANCE_EMPLOYEE_DATE,
        KeyConditionExpression: keyCond,
        FilterExpression: 'attribute_not_exists(is_deleted) OR is_deleted = :f',
        ExpressionAttributeValues: values,
      });
      return rows.map(toDayDto).filter(Boolean);
    } catch (err) {
      if (!isGsiMissingError(err)) throw err;
      warnGsiFallback('PayrollAttendanceDays.listDaysForEmployeeDateRange', err);
      // Fallback: scan is expensive — avoid unless GSI missing.
      let items = [];
      let lastKey;
      do {
        const result = await dynamoDB
          .scan({
            TableName: TABLE_NAME,
            FilterExpression:
              'employeeCode = :emp AND (attribute_not_exists(is_deleted) OR is_deleted = :f)',
            ExpressionAttributeValues: { ':emp': code, ':f': false },
            ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
          })
          .promise();
        items = items.concat(result.Items || []);
        lastKey = result.LastEvaluatedKey;
      } while (lastKey);
      return items
        .map(toDayDto)
        .filter(Boolean)
        .filter((d) => {
          if (!start || !end) return true;
          return d.attendanceDate >= start && d.attendanceDate <= end;
        });
    }
  } catch (err) {
    if (isTableMissingError(err)) return [];
    throw err;
  }
}

/** Soft-delete all draft days for a manager-month before re-import. */
export async function softDeleteDraftDaysForManagerMonth(managerMonthKey) {
  const days = await listDaysForManagerMonth(managerMonthKey);
  const drafts = days.filter(
    (d) => String(d.monthStatus || '').trim() !== ATTENDANCE_MONTH_STATUSES.FINALIZED,
  );
  const now = new Date().toISOString();
  for (const day of drafts) {
    await updateDay(day.attendanceId, {
      is_deleted: true,
      updatedAt: now,
    });
  }
  return { deleted: drafts.length };
}
