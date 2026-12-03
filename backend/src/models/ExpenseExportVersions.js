/**
 * Per-employee / per-month expense export version snapshots.
 * PK: versionKey = `${employeeCode}#${MM-YYYY}`
 *
 * Stores the exact expenseId membership of the last successfully exported
 * "latest" dataset so users can re-export that set without advancing state.
 *
 * Falls back to a local JSON file when the DynamoDB table is not provisioned
 * (same pattern as ExpenseTravelRateSettings).
 */

import fs from 'fs';
import path from 'path';
import { dynamoDB, TABLES } from '../config/dynamodb.js';

const TABLE_NAME = TABLES.EXPENSE_EXPORT_VERSIONS;
const LOCAL_FALLBACK_FILE = path.join(process.cwd(), 'data', 'expense-export-versions.json');

export function buildExportVersionKey(employeeCode, monthYear) {
  return `${String(employeeCode || '').trim()}#${String(monthYear || '').trim()}`;
}

function isDynamoTableMissing(err) {
  if (!err) return false;
  if (err.code === 'ResourceNotFoundException') return true;
  const msg = String(err.message || '');
  return (
    msg.includes('Requested resource not found') ||
    msg.includes('Cannot do operations on a non-existent table')
  );
}

function readLocalStore() {
  try {
    if (!fs.existsSync(LOCAL_FALLBACK_FILE)) return {};
    const raw = fs.readFileSync(LOCAL_FALLBACK_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalStore(store) {
  fs.mkdirSync(path.dirname(LOCAL_FALLBACK_FILE), { recursive: true });
  fs.writeFileSync(LOCAL_FALLBACK_FILE, JSON.stringify(store, null, 2), 'utf8');
}

export async function getExportVersion(employeeCode, monthYear) {
  const code = String(employeeCode || '').trim();
  const my = String(monthYear || '').trim();
  if (!code || !my) return null;
  const versionKey = buildExportVersionKey(code, my);

  try {
    const result = await dynamoDB
      .get({
        TableName: TABLE_NAME,
        Key: { versionKey },
        ConsistentRead: true,
      })
      .promise();
    return result.Item || null;
  } catch (err) {
    if (isDynamoTableMissing(err)) {
      const store = readLocalStore();
      return store[versionKey] || null;
    }
    throw err;
  }
}

/** Upsert snapshot item (service builds history). */
export async function putExportVersion(item) {
  const versionKey = String(item?.versionKey || '').trim();
  if (!versionKey) {
    throw new Error('versionKey is required');
  }

  try {
    await dynamoDB
      .put({
        TableName: TABLE_NAME,
        Item: item,
      })
      .promise();
    return item;
  } catch (err) {
    if (isDynamoTableMissing(err)) {
      const store = readLocalStore();
      store[versionKey] = item;
      writeLocalStore(store);
      return item;
    }
    throw err;
  }
}
