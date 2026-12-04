/**
 * Expense Service
 * 
 * Business logic layer for expense management operations.
 * Handles expense CRUD operations and business rules.
 */

import * as ExpenseModel from '../models/Expenses.js';
import * as ExpenseDocumentsModel from '../models/ExpenseDocuments.js';
import * as ExpenseExportVersionsModel from '../models/ExpenseExportVersions.js';
import * as EmployeeModel from '../models/EmployeeMaster.js';
import {
  isCanonicalExpenseHead,
  validateSubCategoryForHead,
  showCompanyGstInField,
  EXPENSE_SUBCATEGORY_MAP,
} from '../constants/expenseSubCategories.js';
import { buildAuditFields } from '../utils/audit.js';
import {
  canAccessAllExpenseRecords,
  isAdmin,
  isDeveloper,
  isOwnedByUser,
  isSuperAdmin,
} from '../utils/accessControl.js';
import { withApprovalDefaults } from '../utils/approval.js';
import { buildSoftDeleteFields } from '../utils/softDelete.js';
import { logActivity } from '../utils/activityLogger.js';
import * as ExpenseNotificationEmitters from './notificationEmitters.js';
import { DEFAULT_QUERY_LIMIT, parsePaginationOptions, toPaginatedResponse } from '../utils/dynamoPagination.js';
import { toExpenseListDto } from '../utils/listDtos.js';
import { sortExpensesDesc } from '../utils/dynamoSort.js';
import {
  validateExpenseBusinessRules,
  isTravelCarOrBike,
  isTravelTicketTransport,
  isTravelTicketWithPnr,
  isHotelBookingSelf,
  isTravelOutstationAllowance,
  computeOutstationDuration,
  computeOutstationTravelAllowanceAmount,
} from '../utils/expenseValidation.js';
import { computeTravelCarBikeRupeeAmount } from '../utils/expenseTravelAmount.js';
import * as ExpenseTravelRateSettingsService from './expenseTravelRateSettings.service.js';
import * as ExpenseMasterValuesModel from '../models/ExpenseMasterValues.js';
import {
  pickLocationFromPayload,
  resolveLocationFieldsFromRow,
} from '../utils/expenseLocationFields.js';
import { EXPENSE_LEGACY_COMBINED_LOCATION_ATTR } from '../constants/expenseLegacy.js';
import {
  EXPENSE_EXPORT_STATUS,
  isApprovedExpense,
  resolveExportStatus,
} from '../constants/expenseExportStatus.js';
import log from '../utils/logger.js';

const SUB_OR_HEAD_KEYS = ['expenseHead', 'subCategory'];
const OTHER_FORM_FIELDS = [
  'location',
  'purpose',
  'serviceProvider',
  'billNumber',
  'companyGstIn',
  'currency',
  'date',
  'monthYear',
  'pnrNo',
  'fromLocation',
  'toLocation',
  'returnType',
  'kilometers',
  'stayDateFrom',
  'stayDateTo',
  'fuelType',
  'supportingDocument',
];

function trimText(v) {
  if (v === undefined || v === null) {
    return '';
  }
  return String(v).trim();
}

const MONTH_ABBRS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

function resolveMonthYearValue(monthYear, dateValue) {
  const existing = trimText(monthYear);
  if (existing) return existing;
  const dateObj = new Date(dateValue);
  if (Number.isNaN(dateObj.getTime())) return '';
  const month = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const year = String(dateObj.getUTCFullYear());
  return `${month}-${year}`;
}

function sanitizeEmployeeFirstName(authUser) {
  const fromField = trimText(authUser?.firstName);
  const fromFull = trimText(authUser?.fullName).split(/\s+/)[0] || '';
  const raw = fromField || fromFull || 'employee';
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  return cleaned || 'employee';
}

function monthAbbrFromMonthYear(monthYear) {
  const mm = parseInt(String(monthYear || '').split('-')[0], 10);
  if (!Number.isFinite(mm) || mm < 1 || mm > 12) return 'mon';
  return MONTH_ABBRS[mm - 1];
}

/**
 * Next unique outstation proof PDF name for employee + monthYear:
 * firstname_mon(n).pdf — n = existing Travel/OutStation=Yes rows for that month + 1.
 */
async function allocateOutstationProofFileName(authUser, monthYear) {
  const firstName = sanitizeEmployeeFirstName(authUser);
  const abbr = monthAbbrFromMonthYear(monthYear);
  const code = trimText(authUser?.employeeCode);
  const rows = code ? await ExpenseModel.queryExpensesByEmployeeCode(code) : [];
  const targetMonth = trimText(monthYear);
  const matching = (rows || []).filter(
    (row) =>
      String(row?.expenseHead || '').trim() === 'Travel' &&
      String(row?.outStation || '').trim() === 'Yes' &&
      trimText(row?.monthYear) === targetMonth
  );
  let maxN = matching.length;
  const nameRe = new RegExp(`^${firstName}_${abbr}\\((\\d+)\\)\\.pdf$`, 'i');
  for (const row of matching) {
    const docs = Array.isArray(row.documents) ? row.documents : [];
    for (const doc of docs) {
      const match = String(doc?.fileName || '').match(nameRe);
      if (!match) continue;
      const n = parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxN) maxN = n;
    }
  }
  return `${firstName}_${abbr}(${maxN + 1}).pdf`;
}

function normalizeSupportingDocumentLabel(value, hasFile) {
  const t = trimText(value).toLowerCase();
  if (t === 'yes') return 'Yes';
  if (t === 'no') return 'No';
  if (hasFile) return 'Yes';
  return 'No';
}

/** Admin / Super Admin / Developer may view any expense for audit detail/document preview. */
function canViewExpenseForAudit(effectiveRole) {
  return isAdmin(effectiveRole) || isSuperAdmin(effectiveRole) || isDeveloper(effectiveRole);
}

function enrichExpenseRow(row) {
  if (!row || typeof row !== 'object') {
    return row;
  }
  const { location, purpose } = resolveLocationFieldsFromRow(row);
  return { ...row, location, purpose };
}

function rowHasInlineDocumentUrl(row) {
  return (
    Array.isArray(row?.documents) &&
    row.documents.some((d) => d && String(d.fileUrl || '').trim() !== '')
  );
}

/** Legacy rows may store files only on ExpenseDocuments; hydrate inline for list DTO. */
async function attachDocumentsForListRows(rows) {
  return Promise.all(
    (rows || []).map(async (row) => {
      if (!row || rowHasInlineDocumentUrl(row)) {
        return row;
      }
      const sd = String(row.supportingDocument || '').trim().toLowerCase();
      if (sd !== 'yes') {
        return row;
      }
      try {
        const docs = await ExpenseDocumentsModel.getDocumentsByExpenseId(row.expenseId);
        const first = (docs || []).find((d) => d && String(d.fileUrl || '').trim() !== '');
        if (!first) {
          return row;
        }
        return {
          ...row,
          documents: [{ fileName: first.fileName || 'document', fileUrl: first.fileUrl }],
        };
      } catch (err) {
        log.warn('attachDocumentsForListRows failed', {
          expenseId: row.expenseId,
          message: err?.message || err,
        });
        return row;
      }
    })
  );
}

function validateMergedSubCategoryOnUpdate(merged, updateData) {
  if (isTravelOutstationAllowance(merged)) {
    return;
  }
  if (!isCanonicalExpenseHead(merged.expenseHead)) {
    return;
  }
  const sub = merged.subCategory != null ? String(merged.subCategory).trim() : '';
  if (sub) {
    if (!EXPENSE_SUBCATEGORY_MAP[merged.expenseHead].includes(sub)) {
      throw new Error('Sub Category does not match Expense Head');
    }
    return;
  }
  const headOrSubTouched = SUB_OR_HEAD_KEYS.some((k) =>
    Object.prototype.hasOwnProperty.call(updateData, k)
  );
  if (headOrSubTouched) {
    throw new Error('Sub Category is required');
  }
  const otherFormTouched = OTHER_FORM_FIELDS.some((k) =>
    Object.prototype.hasOwnProperty.call(updateData, k)
  );
  if (otherFormTouched) {
    throw new Error('Sub Category is required');
  }
}

/**
 * Get expense by ID
 * @param {string} expenseId - Expense ID
 * @returns {Promise<Object>} Expense record with documents
 */
export const getExpenseById = async (expenseId, authUser = null, effectiveRole = 'User') => {
  try {
    if (!expenseId) {
      throw new Error('expenseId is required');
    }

    log.info('Getting expense:', expenseId);
    const expense = await ExpenseModel.getExpenseById(expenseId);
    if (!expense) {
      throw new Error('Expense not found');
    }

    const canonicalExpenseId = expense.expenseId;

    if (
      authUser &&
      !canAccessAllExpenseRecords(effectiveRole) &&
      !canViewExpenseForAudit(effectiveRole) &&
      !isOwnedByUser(expense, authUser)
    ) {
      const err = new Error('Forbidden');
      err.statusCode = 403;
      throw err;
    }

    const documentsFromTable = await ExpenseDocumentsModel.getDocumentsByExpenseId(canonicalExpenseId);
    const inlineDocuments = Array.isArray(expense.documents) ? expense.documents : [];
    const documents = inlineDocuments.length > 0 ? inlineDocuments : documentsFromTable;
    return enrichExpenseRow({
      ...expense,
      documents,
    });
  } catch (error) {
    log.error('Error getting expense:', error);
    throw error;
  }
};

/**
 * Full expense + documents for Audit Eye view (read-only).
 * @returns {Promise<{ expense: Object, documents: Array }>}
 */
export const getExpenseFullDetails = async (expenseId, authUser = null, effectiveRole = 'User') => {
  if (!expenseId) {
    throw new Error('expenseId is required');
  }

  const expense = await ExpenseModel.getExpenseById(expenseId);
  if (!expense) {
    const err = new Error('Expense not found');
    err.statusCode = 404;
    throw err;
  }

  const canonicalExpenseId = expense.expenseId;

  if (
    authUser &&
    !canAccessAllExpenseRecords(effectiveRole) &&
    !canViewExpenseForAudit(effectiveRole) &&
    !isOwnedByUser(expense, authUser)
  ) {
    const err = new Error('Forbidden');
    err.statusCode = 403;
    throw err;
  }

  const documentsFromTable = await ExpenseDocumentsModel.getDocumentsByExpenseId(canonicalExpenseId);
  const inlineDocuments = Array.isArray(expense.documents) ? expense.documents : [];
  const documentSource = inlineDocuments.length > 0 ? inlineDocuments : documentsFromTable;
  const documents = (documentSource || [])
    .filter((row) => row && String(row.fileUrl || '').trim() !== '')
    .map((row) => ({
      documentId: row.documentId || '',
      fileName: row.fileName || 'document',
      fileUrl: String(row.fileUrl).trim(),
    }));

  return {
    expense: enrichExpenseRow({ ...expense }),
    documents,
  };
};

/**
 * Get expenses with filters
 * @param {Object} filters - Filter criteria
 * @param {Object} options - Pagination options
 * @returns {Promise<Object>} List of expenses
 */
export const getExpenses = async (filters = {}, options = {}, authUser = null, effectiveRole = 'User') => {
  try {
    log.info('Getting expenses with filters:', filters);
    const isAll = !authUser || canAccessAllExpenseRecords(effectiveRole);
    const pagination = parsePaginationOptions({
      limit: options.limit ?? DEFAULT_QUERY_LIMIT,
      cursor: options.cursor ?? options.nextCursor,
    });

    let rows;
    let lastEvaluatedKey = null;

    if (isAll) {
      const result = await ExpenseModel.getAllExpenses(filters, pagination);
      if (result && typeof result === 'object' && Array.isArray(result.items)) {
        rows = result.items;
        lastEvaluatedKey = result.lastEvaluatedKey;
      } else {
        rows = result;
      }
    } else {
      const code = String(authUser.employeeCode || '').trim();
      const page = await ExpenseModel.queryExpensesByEmployeeCodePage(code, pagination);
      rows = page.items;
      lastEvaluatedKey = page.lastEvaluatedKey;
    }

    const withDocuments = options.skipDocumentHydration
      ? rows
      : await attachDocumentsForListRows(rows);
    const mapped = sortExpensesDesc(
      withDocuments.map((row) => toExpenseListDto(row, enrichExpenseRow))
    );

    return toPaginatedResponse(mapped, lastEvaluatedKey);
  } catch (error) {
    log.error('Error getting expenses:', error);
    throw error;
  }
};

/**
 * Create new expense
 * @param {Object} expenseData - Expense data
 * @param {string} userId - User ID creating the expense (for audit)
 * @returns {Promise<Object>} Created expense record
 */
export const createExpense = async (expenseData, documents = [], authUser = null) => {
  try {
    if (!authUser?.employeeCode) {
      const err = new Error('Unauthorized');
      err.statusCode = 401;
      throw err;
    }

    const raw = expenseData && typeof expenseData === 'object' ? expenseData : {};

    const expenseHead = trimText(raw.expenseHead);
    const subCategory = trimText(raw.subCategory);
    const serviceProvider = trimText(raw.serviceProvider);
    const billNumber = trimText(raw.billNumber);
    let date = trimText(raw.date);
    const monthYear = trimText(raw.monthYear);
    const travelCarBike = isTravelCarOrBike(expenseHead, subCategory || '');
  const travelOutstation = isTravelOutstationAllowance(raw);
    const travelTicket = isTravelTicketTransport(expenseHead, subCategory || '');
    const hotelSelf = isHotelBookingSelf(expenseHead, subCategory || '');

    if (!expenseHead) {
      throw new Error('Expense Head is required');
    }
    if (!travelCarBike && !travelOutstation) {
      if (!serviceProvider) {
        throw new Error('Service Provider Name is required');
      }
      if (!billNumber) {
        throw new Error('Invoice Number is required');
      }
    }
    if (!date && hotelSelf) {
      date = trimText(raw.stayDateFrom) || trimText(raw.stayDateTo);
    }
    if (!date && travelOutstation) {
      date = trimText(raw.arrivalDate);
    }
    if (!date) {
      throw new Error('date is required');
    }

    // Storage key remains `location`; UI label is City. Accept `city` / legacy combined.
    let location = pickLocationFromPayload(raw);
    let purpose = trimText(raw.purpose);
    const legacyCombined = trimText(raw[EXPENSE_LEGACY_COMBINED_LOCATION_ATTR]);
    if (!purpose && legacyCombined) {
      purpose = legacyCombined;
    }
    if (!location && !travelOutstation) {
      throw new Error('City is required');
    }
    if (!purpose && !travelOutstation) {
      throw new Error('Purpose is required');
    }

    if (!travelOutstation) {
      validateSubCategoryForHead(expenseHead, subCategory || undefined);
    }

    const employeeRow = await EmployeeModel.getEmployeeByCode(authUser.employeeCode);
    const employeeEmail =
      String(employeeRow?.officialEmail || employeeRow?.personalEmail || '').trim() || '';

    const auditFields = buildAuditFields(authUser);
    const employeeName =
      String(authUser.fullName || '').trim() ||
      `${String(authUser.firstName || '').trim()} ${String(authUser.lastName || '').trim()}`.trim() ||
      String(authUser.employeeCode || '').trim();

    const travelExtras = {};
    const pnrNo = trimText(raw.pnrNo);
    let fromLoc = trimText(raw.fromLocation);
    let toLoc = trimText(raw.toLocation);
    const retT = trimText(raw.returnType);

    let resolvedServiceProvider = serviceProvider;
    let resolvedLocation = location;
    const [ensuredSp, ensuredLoc, ensuredFrom, ensuredTo] = await Promise.all([
      resolvedServiceProvider
        ? ExpenseMasterValuesModel.ensureMasterValue(
            ExpenseMasterValuesModel.MASTER_TYPES.SERVICE_PROVIDER,
            resolvedServiceProvider,
          )
        : Promise.resolve(resolvedServiceProvider),
      resolvedLocation
        ? ExpenseMasterValuesModel.ensureMasterValue(
            ExpenseMasterValuesModel.MASTER_TYPES.LOCATION,
            resolvedLocation,
          )
        : Promise.resolve(resolvedLocation),
      fromLoc
        ? ExpenseMasterValuesModel.ensureMasterValue(
            ExpenseMasterValuesModel.MASTER_TYPES.LOCATION,
            fromLoc,
          )
        : Promise.resolve(fromLoc),
      toLoc
        ? ExpenseMasterValuesModel.ensureMasterValue(
            ExpenseMasterValuesModel.MASTER_TYPES.LOCATION,
            toLoc,
          )
        : Promise.resolve(toLoc),
    ]);
    resolvedServiceProvider = ensuredSp;
    resolvedLocation = ensuredLoc;
    fromLoc = ensuredFrom;
    toLoc = ensuredTo;

    if (pnrNo && isTravelTicketWithPnr(expenseHead, subCategory || '')) {
      travelExtras.pnrNo = pnrNo;
    }
    if (fromLoc) {
      travelExtras.fromLocation = fromLoc;
    }
    if (toLoc) {
      travelExtras.toLocation = toLoc;
    }
    if (retT) {
      travelExtras.returnType = retT;
    }
    if (
      raw.kilometers !== undefined &&
      raw.kilometers !== null &&
      trimText(raw.kilometers) !== ''
    ) {
      const km = Number(raw.kilometers);
      if (Number.isFinite(km)) {
        travelExtras.kilometers = km;
      }
    }

    if (travelCarBike) {
      const ft = trimText(raw.fuelType);
      if (ft !== 'Petrol/Diesel' && ft !== 'Electric') {
        throw new Error('fuelType must be Petrol/Diesel or Electric for Travel Car/Bike');
      }
      travelExtras.fuelType = ft;
    }

    let amountNum;
    const outstationDuration = travelOutstation ? computeOutstationDuration(raw) : null;
    if (travelOutstation) {
      if (!outstationDuration) {
        throw new Error('Departure datetime cannot be earlier than arrival datetime');
      }
      const allowance = computeOutstationTravelAllowanceAmount(outstationDuration.durationHours);
      if (allowance == null) {
        throw new Error('Unable to calculate Travel Allowance amount');
      }
      amountNum = allowance;
    } else if (travelCarBike) {
      const rates = await ExpenseTravelRateSettingsService.getTravelRateSettingsForApi();
      amountNum = computeTravelCarBikeRupeeAmount({
        expenseHead,
        subCategory: subCategory || '',
        kilometers: travelExtras.kilometers,
        fuelType: travelExtras.fuelType,
        rates: { car: rates.car, bike: rates.bike },
      });
    } else {
      const amountRaw = raw.amount;
      if (amountRaw === undefined || amountRaw === null || trimText(amountRaw) === '') {
        throw new Error('Amount is required');
      }
      amountNum = Number(amountRaw);
      if (Number.isNaN(amountNum)) {
        throw new Error('Amount must be a number');
      }
    }

    const hotelExtras = {};
    const sdf = trimText(raw.stayDateFrom);
    const sdt = trimText(raw.stayDateTo);
    if (sdf) {
      hotelExtras.stayDateFrom = sdf;
    }
    if (sdt) {
      hotelExtras.stayDateTo = sdt;
    }

    const hasUploadedDocs = Array.isArray(documents) && documents.length > 0;
    let supportingDocument = normalizeSupportingDocumentLabel(
      raw.supportingDocument,
      hasUploadedDocs
    );
    if (travelCarBike) {
      supportingDocument = 'No';
    }
    if (travelOutstation) {
      if (!hasUploadedDocs) {
        throw new Error('Arrival and departure proof PDF is required for Travel OutStation');
      }
      supportingDocument = 'Yes';
    }
    if (supportingDocument === 'Yes' && !hasUploadedDocs) {
      throw new Error('Supporting document file is required when Supporting Document is Yes');
    }

    const resolvedMonthYear = resolveMonthYearValue(monthYear, date);
    let documentsForItem =
      supportingDocument === 'No' || travelCarBike ? [] : [...(documents || [])];

    if (travelOutstation && documentsForItem.length > 0) {
      const authoritativeName = await allocateOutstationProofFileName(
        authUser,
        resolvedMonthYear
      );
      documentsForItem = documentsForItem.slice(0, 1).map((doc) => ({
        ...doc,
        fileName: authoritativeName,
      }));
    }

    if (travelOutstation && !outstationDuration) {
      throw new Error('Departure datetime cannot be earlier than arrival datetime');
    }

    const currencyRaw = trimText(raw.currency);
    const currency =
      currencyRaw === 'USD' ||
      currencyRaw === 'GBP' ||
      currencyRaw === 'EUR' ||
      currencyRaw === 'INR'
        ? currencyRaw
        : undefined;

    let companyGstIn;
    if (showCompanyGstInField(expenseHead, subCategory || '')) {
      const gst = trimText(raw.companyGstIn);
      if (gst !== 'Yes' && gst !== 'No') {
        throw new Error("Company's GSTIN added in the Invoice is required (Yes or No)");
      }
      companyGstIn = gst;
    }

    const basePayload = {
      expenseHead,
      ...(subCategory ? { subCategory } : {}),
      ...(travelCarBike
        ? { serviceProvider: '', billNumber: '' }
        : travelOutstation
          ? { serviceProvider: '', billNumber: '' }
          : { serviceProvider: resolvedServiceProvider, billNumber }),
      date,
      ...(resolvedMonthYear ? { monthYear: resolvedMonthYear } : monthYear ? { monthYear } : {}),
      location: travelOutstation ? '' : resolvedLocation,
      purpose: travelOutstation ? '' : purpose,
      employeeId: String(authUser.employeeCode || '').trim(),
      employeeName,
      employeeEmail,
      amount: amountNum,
      supportingDocument,
      ...(currency ? { currency } : {}),
      ...(companyGstIn ? { companyGstIn } : {}),
      ...travelExtras,
      ...hotelExtras,
      ...(travelOutstation
        ? {
            outStation: 'Yes',
            arrivalDate: trimText(raw.arrivalDate),
            arrivalTime: trimText(raw.arrivalTime),
            departureDate: trimText(raw.departureDate),
            departureTime: trimText(raw.departureTime),
            durationHours: outstationDuration?.durationHours,
            durationDays: outstationDuration?.durationDays,
            travelAllowanceAmount: amountNum,
          }
        : {
            outStation: expenseHead === 'Travel' ? 'No' : undefined,
          }),
    };

    validateExpenseBusinessRules(basePayload);

    const payload = {
      ...withApprovalDefaults(basePayload),
      ...auditFields,
      documents: documentsForItem,
      createdAt: raw.createdAt || auditFields.created_at || undefined,
      updatedAt: auditFields.updated_at || undefined,
    };

    log.info('Creating expense (sanitized keys):', {
      expenseHead: payload.expenseHead,
      subCategory: payload.subCategory,
      hasLocation: Boolean(payload.location),
      hasPurpose: Boolean(payload.purpose),
      amount: payload.amount,
      employeeId: payload.employeeId,
    });
    const expense = await ExpenseModel.createExpense(payload);
    await logActivity({
      actorEmployeeCode: authUser?.employeeCode || '',
      actorName: authUser?.fullName || '',
      actorRole: authUser?.role || '',
      module: 'expenses',
      actionType: 'CREATE',
      targetEntity: 'expense',
      targetId: expense.expenseId,
      newValue: {
        approval_status: expense.approval_status || expense.auditStatus || 'Pending',
        amount: expense.amount,
      },
      metadata: {
        description: 'Expense Created',
        ownerEmployeeCode:
          expense.created_by_employee_code || authUser?.employeeCode || '',
      },
    });

    const mergedDocuments = [];
    if (supportingDocument === 'Yes') {
      if (Array.isArray(documentsForItem)) {
        mergedDocuments.push(...documentsForItem);
      }
      if (Array.isArray(raw.documents) && raw.documents.every((d) => d && typeof d === 'object')) {
        mergedDocuments.push(...raw.documents);
      }
    }
    const savedDocuments = (
      await Promise.all(
        mergedDocuments
          .filter((document) => document?.fileName && document?.fileUrl)
          .map((document) =>
            ExpenseDocumentsModel.createDocument({
              expenseId: expense.expenseId,
              fileName: document.fileName,
              fileUrl: document.fileUrl,
              created_by_employee_code: auditFields.created_by_employee_code || '',
              created_by_name: auditFields.created_by_name || '',
              created_by_role: auditFields.created_by_role || '',
              created_by_user_id: auditFields.created_by_user_id || '',
              created_by_first_name: auditFields.created_by_first_name || '',
              created_by_last_name: auditFields.created_by_last_name || '',
              created_by: auditFields.created_by || '',
            }),
          ),
      )
    );

    void ExpenseNotificationEmitters.emitExpenseSubmitted(expense, authUser?.employeeCode);

    return {
      ...enrichExpenseRow(expense),
      documents: savedDocuments,
    };
  } catch (error) {
    log.error('Error creating expense:', error);
    throw error;
  }
};

/**
 * Update expense
 * @param {string} expenseId - Expense ID
 * @param {Object} updateData - Fields to update
 * @returns {Promise<Object>} Updated expense record
 */
export const updateExpense = async (expenseId, updateData, authUser = null, effectiveRole = 'User') => {
  try {
    if (!expenseId) {
      throw new Error('expenseId is required');
    }

    if (updateData?.amount !== undefined && Number.isNaN(Number(updateData.amount))) {
      throw new Error('amount must be a number');
    }

    const existing = await ExpenseModel.getExpenseById(expenseId);
    if (!existing) {
      throw new Error('Expense not found');
    }
    const canonicalExpenseId = existing.expenseId;
    if (authUser && !canAccessAllExpenseRecords(effectiveRole) && !isOwnedByUser(existing, authUser)) {
      const err = new Error('Forbidden');
      err.statusCode = 403;
      throw err;
    }

    const updatePayload = {
      ...updateData,
    };

    const existingAuditStatus = String(
      existing.auditStatus ?? existing.approval_status ?? 'Pending'
    ).trim();
    if (existingAuditStatus === 'Rejected') {
      updatePayload.approval_status = 'Pending';
      updatePayload.auditStatus = 'Pending';
      updatePayload.approved_by = '';
      updatePayload.approved_at = '';
      updatePayload.rejected_by = '';
      updatePayload.rejected_at = '';
      updatePayload.auditReason = '';
      updatePayload.approval_comments = '';
      updatePayload.auditedBy = '';
      updatePayload.auditedAt = '';
    }

    delete updatePayload.employeeName;
    delete updatePayload.employeeId;
    delete updatePayload.employeeEmail;

    const nextHead =
      updatePayload.expenseHead !== undefined
        ? trimText(updatePayload.expenseHead)
        : trimText(existing.expenseHead);
    const nextSubRaw =
      updatePayload.subCategory !== undefined
        ? updatePayload.subCategory
        : existing.subCategory;
    const nextSub = nextSubRaw != null ? String(nextSubRaw).trim() : '';
    const travelOutstation = isTravelOutstationAllowance({
      ...existing,
      ...updatePayload,
      expenseHead: nextHead,
      subCategory: nextSub,
    });

    if (isTravelCarOrBike(nextHead, nextSub)) {
      updatePayload.serviceProvider = '';
      updatePayload.billNumber = '';
      updatePayload.supportingDocument = 'No';
    }
    if (travelOutstation) {
      updatePayload.serviceProvider = '';
      updatePayload.billNumber = '';
      updatePayload.location = '';
      updatePayload.purpose = '';
      const outstationDuration = computeOutstationDuration({ ...existing, ...updatePayload });
      if (!outstationDuration) {
        throw new Error('Departure datetime cannot be earlier than arrival datetime');
      }
      updatePayload.durationHours = outstationDuration.durationHours;
      updatePayload.durationDays = outstationDuration.durationDays;
      const allowance = computeOutstationTravelAllowanceAmount(outstationDuration.durationHours);
      if (allowance == null) {
        throw new Error('Unable to calculate Travel Allowance amount');
      }
      updatePayload.amount = allowance;
      updatePayload.travelAllowanceAmount = allowance;
    }

    const sdUpdate = trimText(updatePayload.supportingDocument);
    if (sdUpdate.toLowerCase() === 'no') {
      const existingDocs = await ExpenseDocumentsModel.getDocumentsByExpenseId(canonicalExpenseId);
      for (const d of existingDocs) {
        if (d?.documentId) {
          await ExpenseDocumentsModel.deleteDocument(d.documentId);
        }
      }
      updatePayload.documents = [];
      updatePayload.supportingDocument = 'No';
    } else if (sdUpdate.toLowerCase() === 'yes') {
      updatePayload.supportingDocument = 'Yes';
    }

    // Normalize City alias → location before merge; never persist a separate `city` attribute.
    if (updatePayload.city !== undefined && updatePayload.location === undefined) {
      updatePayload.location = pickLocationFromPayload(updatePayload);
    }
    if (Object.prototype.hasOwnProperty.call(updatePayload, 'city')) {
      delete updatePayload.city;
    }

    const merged = {
      ...existing,
      ...updatePayload,
    };

    const mergedSub = merged.subCategory != null ? String(merged.subCategory).trim() : '';
    const resolvedLp = resolveLocationFieldsFromRow(merged);
    if (!travelOutstation) {
      if (!resolvedLp.location) {
        throw new Error('City is required');
      }
      if (!resolvedLp.purpose) {
        throw new Error('Purpose is required');
      }
      merged.location = resolvedLp.location;
      merged.purpose = resolvedLp.purpose;
      updatePayload.location = resolvedLp.location;
      updatePayload.purpose = resolvedLp.purpose;
    } else {
      merged.location = '';
      merged.purpose = '';
      updatePayload.location = '';
      updatePayload.purpose = '';
    }

    if (isHotelBookingSelf(merged.expenseHead, mergedSub)) {
      const derivedDate =
        trimText(merged.stayDateFrom) ||
        trimText(merged.stayDateTo) ||
        trimText(merged.date);
      if (derivedDate) {
        updatePayload.date = derivedDate;
        merged.date = derivedDate;
      }
    }

    if (!isTravelCarOrBike(merged.expenseHead, mergedSub)) {
      updatePayload.fuelType = '';
    }
    // Preserve historical PNR on Taxi/Auto/Bus (and other non-PNR modes). Only clear when
    // the expense leaves a Flight/Train subcategory that previously required PNR.
    {
      const wasWithPnr = isTravelTicketWithPnr(existing.expenseHead, existing.subCategory);
      const nowWithPnr = isTravelTicketWithPnr(merged.expenseHead, mergedSub);
      if (!nowWithPnr && wasWithPnr) {
        updatePayload.pnrNo = '';
      } else if (!nowWithPnr) {
        delete updatePayload.pnrNo;
      }
    }

    if (showCompanyGstInField(merged.expenseHead, mergedSub)) {
      const gst = trimText(updatePayload.companyGstIn ?? merged.companyGstIn);
      if (gst !== 'Yes' && gst !== 'No') {
        throw new Error("Company's GSTIN added in the Invoice is required (Yes or No)");
      }
      updatePayload.companyGstIn = gst;
    }

    if (trimText(updatePayload.supportingDocument).toLowerCase() === 'yes') {
      const hasNewDocs = Array.isArray(updatePayload.documents) && updatePayload.documents.length > 0;
      let hasOldDocs = Array.isArray(existing.documents) && existing.documents.length > 0;
      if (!hasOldDocs) {
        const tableDocs = await ExpenseDocumentsModel.getDocumentsByExpenseId(canonicalExpenseId);
        hasOldDocs = (tableDocs || []).some((d) => d && String(d.fileUrl || '').trim() !== '');
      }
      if (!hasNewDocs && !hasOldDocs) {
        throw new Error('Supporting document file is required when Supporting Document is Yes');
      }
    }

    validateMergedSubCategoryOnUpdate(merged, updatePayload);

    if (isTravelCarOrBike(merged.expenseHead, mergedSub)) {
      const rates = await ExpenseTravelRateSettingsService.getTravelRateSettingsForApi();
      const authoritative = computeTravelCarBikeRupeeAmount({
        expenseHead: merged.expenseHead,
        subCategory: mergedSub,
        kilometers: merged.kilometers,
        fuelType: merged.fuelType,
        rates: { car: rates.car, bike: rates.bike },
      });
      updatePayload.amount = authoritative;
      merged.amount = authoritative;
    }

    validateExpenseBusinessRules(merged);

    const replacementDocs =
      Array.isArray(updatePayload.documents) && updatePayload.documents.length > 0
        ? updatePayload.documents.filter((d) => d && String(d.fileUrl || '').trim() !== '')
        : [];

    log.info('Updating expense:', { routeOrClientId: expenseId, dynamoKey: canonicalExpenseId });
    const updated = await ExpenseModel.updateExpense(canonicalExpenseId, updatePayload);

    // After expense row is updated with the new document reference, replace ExpenseDocuments
    // rows so table storage matches the inline documents (do not delete old rows first).
    if (replacementDocs.length > 0) {
      const previousDocs = await ExpenseDocumentsModel.getDocumentsByExpenseId(canonicalExpenseId);
      await Promise.all(
        replacementDocs.map((doc) =>
          ExpenseDocumentsModel.createDocument({
            expenseId: canonicalExpenseId,
            fileName: doc.fileName || 'document',
            fileUrl: doc.fileUrl,
            created_by_employee_code:
              authUser?.employeeCode || existing.created_by_employee_code || '',
            created_by_name: authUser?.fullName || existing.created_by_name || '',
            created_by_role: authUser?.role || existing.created_by_role || '',
          }),
        ),
      );
      await Promise.all(
        (previousDocs || [])
          .filter((d) => d?.documentId)
          .map((d) => ExpenseDocumentsModel.deleteDocument(d.documentId)),
      );
    }

    await logActivity({
      actorEmployeeCode: authUser?.employeeCode || '',
      actorName: authUser?.fullName || '',
      actorRole: authUser?.role || '',
      module: 'expenses',
      actionType: 'UPDATE',
      targetEntity: 'expense',
      targetId: canonicalExpenseId,
    });
    return enrichExpenseRow(updated);
  } catch (error) {
    log.error('Error updating expense:', error);
    throw error;
  }
};

/**
 * Delete expense
 * @param {string} expenseId - Expense ID
 * @param {string} userId - User ID making the deletion (for audit)
 * @returns {Promise<Object>} Deletion result
 */
export const deleteExpense = async (expenseId, userId, authUser = null, effectiveRole = 'User') => {
  try {
    if (!expenseId) {
      throw new Error('expenseId is required');
    }

    const existing = await ExpenseModel.getExpenseById(expenseId);
    if (!existing) {
      throw new Error('Expense not found');
    }
    const canonicalExpenseId = existing.expenseId;
    if (authUser && !canAccessAllExpenseRecords(effectiveRole) && !isOwnedByUser(existing, authUser)) {
      const err = new Error('Forbidden');
      err.statusCode = 403;
      throw err;
    }

    log.info('Deleting expense:', { routeOrClientId: expenseId, dynamoKey: canonicalExpenseId });
    const documents = await ExpenseDocumentsModel.getDocumentsByExpenseId(canonicalExpenseId);
    for (const document of documents) {
      await ExpenseDocumentsModel.deleteDocument(document.documentId);
    }

    const deleted = await ExpenseModel.updateExpense(canonicalExpenseId, buildSoftDeleteFields(authUser));
    await logActivity({
      actorEmployeeCode: authUser?.employeeCode || '',
      actorName: authUser?.fullName || '',
      actorRole: authUser?.role || '',
      module: 'expenses',
      actionType: 'DELETE',
      targetEntity: 'expense',
      targetId: canonicalExpenseId,
    });
    return enrichExpenseRow(deleted);
  } catch (error) {
    log.error('Error deleting expense:', error);
    throw error;
  }
};

function assertCanModerateExpenseAudit(effectiveRole) {
  if (!isAdmin(effectiveRole) && !isSuperAdmin(effectiveRole) && !isDeveloper(effectiveRole)) {
    const err = new Error('Forbidden');
    err.statusCode = 403;
    throw err;
  }
}

/**
 * Employee directory for Audit Expenses filter dropdown (Admin / Super Admin / Developer).
 * Uses expenses module authorization — not User Management module access.
 */
export const getAuditEmployeeDirectory = async (options = {}, effectiveRole = 'User') => {
  assertCanModerateExpenseAudit(effectiveRole);
  const result = await EmployeeModel.getAllEmployees(options);
  return { data: result.data || [], nextCursor: result.nextCursor ?? null };
};

/**
 * Organization-wide expense list for Audit Expenses (Admin / Super Admin / Developer).
 * Filters are applied in DynamoDB (employeeId, month, year).
 */
export const getExpensesForAudit = async (
  filters = {},
  options = {},
  authUser = null,
  effectiveRole = 'User'
) => {
  assertCanModerateExpenseAudit(effectiveRole);
  const pagination = parsePaginationOptions({
    limit: options.limit ?? DEFAULT_QUERY_LIMIT,
    cursor: options.cursor ?? options.nextCursor,
  });
  const page = await ExpenseModel.queryExpensesForAuditPage(filters, pagination);
  const mapped = sortExpensesDesc(
    page.items.map((row) => toExpenseListDto(row, enrichExpenseRow))
  );
  return toPaginatedResponse(mapped, page.lastEvaluatedKey);
};

export const listExpenseServiceProviders = async () => {
  return ExpenseMasterValuesModel.listServiceProviders();
};

export const listExpenseLocations = async () => {
  return ExpenseMasterValuesModel.listLocations();
};

export const getAuditApprovedTotal = async (filters = {}, authUser = null, effectiveRole = 'User') => {
  assertCanModerateExpenseAudit(effectiveRole);
  const total = await ExpenseModel.sumApprovedAuditAmounts(filters);
  return { total };
};

export const approveExpense = async (expenseId, authUser, effectiveRole) => {
  assertCanModerateExpenseAudit(effectiveRole);
  const existing = await ExpenseModel.getExpenseById(expenseId);
  if (!existing) {
    const err = new Error('Expense not found');
    err.statusCode = 404;
    throw err;
  }

  const now = new Date().toISOString();
  const auditor = authUser?.fullName || authUser?.employeeCode || '';
  const patch = {
    approval_status: 'Approved',
    auditStatus: 'Approved',
    approved_by: auditor,
    approved_at: now,
    auditedBy: auditor,
    auditedAt: now,
    auditReason: '',
    approval_comments: '',
    rejected_by: '',
    rejected_at: '',
    updatedAt: now,
    updated_at: now,
  };

  // Default export tracking: Pending Export unless already Exported.
  if (resolveExportStatus(existing) !== EXPENSE_EXPORT_STATUS.EXPORTED) {
    patch.exportStatus = EXPENSE_EXPORT_STATUS.PENDING;
  }

  const updated = await ExpenseModel.updateExpense(existing.expenseId, patch);
  await logActivity({
    actorEmployeeCode: authUser?.employeeCode || '',
    actorName: authUser?.fullName || '',
    actorRole: authUser?.role || '',
    module: 'expenses',
    actionType: 'UPDATE',
    targetEntity: 'expense',
    targetId: existing.expenseId,
    oldValue: {
      approval_status: existing.approval_status || existing.auditStatus || '',
    },
    newValue: {
      approval_status: 'Approved',
    },
    metadata: {
      action: 'audit_approve',
      description: 'Expense Approved',
      ownerEmployeeCode: existing.created_by_employee_code || '',
      approvalRemark: '',
    },
  });
  void ExpenseNotificationEmitters.emitExpenseApproved(updated, authUser?.employeeCode);
  return enrichExpenseRow(updated);
};

/**
 * Approved + Pending Export expenses from months before the selected MM-YYYY.
 * Scoped to a single employee (own records, or admin selecting one employee).
 */
/**
 * Fetch ALL expenses for an employee + month/year for Export Data.
 * Does not rely on frontend pagination / Load More.
 */
export const getExpensesForExport = async (
  { month, year, employeeCode: requestedCode } = {},
  authUser,
  effectiveRole
) => {
  const mm = String(month ?? '').trim().padStart(2, '0');
  const yyyy = String(year ?? '').trim();
  if (!/^\d{2}$/.test(mm) || Number(mm) < 1 || Number(mm) > 12 || !/^\d{4}$/.test(yyyy)) {
    const err = new Error('month and year are required (MM and YYYY)');
    err.statusCode = 400;
    throw err;
  }

  const selfCode = String(authUser?.employeeCode || '').trim();
  let targetCode = selfCode;
  const requested = String(requestedCode || '').trim();

  if (canAccessAllExpenseRecords(effectiveRole) && requested) {
    targetCode = requested;
  } else if (requested && requested !== selfCode) {
    const err = new Error('Forbidden');
    err.statusCode = 403;
    throw err;
  }

  if (!targetCode) {
    const err = new Error('employeeCode is required');
    err.statusCode = 400;
    throw err;
  }

  const rows = await ExpenseModel.queryExpensesForExportMonthYear(targetCode, mm, yyyy);
  return rows.map((row) => toExpenseListDto(row, enrichExpenseRow));
};

export const getPendingPreviousExportExpenses = async (
  { month, year, employeeCode: requestedCode } = {},
  authUser,
  effectiveRole
) => {
  const mm = String(month ?? '').trim().padStart(2, '0');
  const yyyy = String(year ?? '').trim();
  if (!/^\d{2}$/.test(mm) || Number(mm) < 1 || Number(mm) > 12 || !/^\d{4}$/.test(yyyy)) {
    const err = new Error('month and year are required (MM and YYYY)');
    err.statusCode = 400;
    throw err;
  }
  const beforeMonthYear = `${mm}-${yyyy}`;

  const selfCode = String(authUser?.employeeCode || '').trim();
  let targetCode = selfCode;
  const requested = String(requestedCode || '').trim();

  if (canAccessAllExpenseRecords(effectiveRole) && requested) {
    targetCode = requested;
  } else if (requested && requested !== selfCode) {
    const err = new Error('Forbidden');
    err.statusCode = 403;
    throw err;
  }

  if (!targetCode) {
    const err = new Error('employeeCode is required');
    err.statusCode = 400;
    throw err;
  }

  const rows = await ExpenseModel.queryPendingExportPreviousMonths(targetCode, beforeMonthYear);
  return rows.map((row) => toExpenseListDto(row, enrichExpenseRow));
};

function resolveExportTargetEmployeeCode(requestedCode, authUser, effectiveRole) {
  const selfCode = String(authUser?.employeeCode || '').trim();
  let targetCode = selfCode;
  const requested = String(requestedCode || '').trim();

  if (canAccessAllExpenseRecords(effectiveRole) && requested) {
    targetCode = requested;
  } else if (requested && requested !== selfCode) {
    const err = new Error('Forbidden');
    err.statusCode = 403;
    throw err;
  }

  if (!targetCode) {
    const err = new Error('employeeCode is required');
    err.statusCode = 400;
    throw err;
  }
  return targetCode;
}

function normalizeExpenseIdSet(ids) {
  return [
    ...new Set(
      (Array.isArray(ids) ? ids : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b));
}

function expenseIdSetsEqual(a, b) {
  const left = normalizeExpenseIdSet(a);
  const right = normalizeExpenseIdSet(b);
  if (left.length !== right.length) return false;
  return left.every((id, idx) => id === right[idx]);
}

/**
 * Compare last successfully exported snapshot vs currently eligible month records.
 * GET /api/expenses/export/version-info
 */
export const getExpenseExportVersionInfo = async (
  { month, year, employeeCode: requestedCode } = {},
  authUser,
  effectiveRole,
) => {
  const mm = String(month ?? '').trim().padStart(2, '0');
  const yyyy = String(year ?? '').trim();
  if (!/^\d{2}$/.test(mm) || Number(mm) < 1 || Number(mm) > 12 || !/^\d{4}$/.test(yyyy)) {
    const err = new Error('month and year are required (MM and YYYY)');
    err.statusCode = 400;
    throw err;
  }
  const monthYear = `${mm}-${yyyy}`;
  const targetCode = resolveExportTargetEmployeeCode(requestedCode, authUser, effectiveRole);

  const latestRows = await ExpenseModel.queryExpensesForExportMonthYear(targetCode, mm, yyyy);
  const latestExpenseIds = normalizeExpenseIdSet(
    latestRows.map((row) => row.expenseId || row.expense_id),
  );

  const snapshot = await ExpenseExportVersionsModel.getExportVersion(targetCode, monthYear);
  const previousExpenseIds = normalizeExpenseIdSet(snapshot?.expenseIds);
  const hasPrevious = previousExpenseIds.length > 0;
  const datasetChanged = hasPrevious && !expenseIdSetsEqual(previousExpenseIds, latestExpenseIds);

  return {
    employeeCode: targetCode,
    monthYear,
    hasPrevious,
    datasetChanged,
    previousCount: previousExpenseIds.length,
    previousExpenseIds,
    previousVersion: snapshot?.version || null,
    previousExportedAt: snapshot?.exportedAt || null,
    latestCount: latestExpenseIds.length,
    latestExpenseIds,
  };
};

/**
 * Persist last successful "latest" export membership for employee+month.
 * POST /api/expenses/export/save-version — only after successful PDF generation.
 */
export const saveExpenseExportVersion = async (body, authUser, effectiveRole) => {
  const mm = String(body?.month ?? '').trim().padStart(2, '0');
  const yyyy = String(body?.year ?? '').trim();
  if (!/^\d{2}$/.test(mm) || Number(mm) < 1 || Number(mm) > 12 || !/^\d{4}$/.test(yyyy)) {
    const err = new Error('month and year are required (MM and YYYY)');
    err.statusCode = 400;
    throw err;
  }
  const monthYear = `${mm}-${yyyy}`;
  const targetCode = resolveExportTargetEmployeeCode(
    body?.employeeCode,
    authUser,
    effectiveRole,
  );

  const latestRows = await ExpenseModel.queryExpensesForExportMonthYear(targetCode, mm, yyyy);
  const latestExpenseIds = normalizeExpenseIdSet(
    latestRows.map((row) => row.expenseId || row.expense_id),
  );
  const requestedIds = normalizeExpenseIdSet(body?.expenseIds);

  // Server trusts only the currently eligible dataset for advancing the version.
  if (requestedIds.length > 0 && !expenseIdSetsEqual(requestedIds, latestExpenseIds)) {
    const err = new Error(
      'Export version expenseIds must match the current eligible approved dataset for this employee and month',
    );
    err.statusCode = 400;
    throw err;
  }

  if (latestExpenseIds.length === 0) {
    const err = new Error('No eligible expenses to save as an export version');
    err.statusCode = 400;
    throw err;
  }

  const existing = await ExpenseExportVersionsModel.getExportVersion(targetCode, monthYear);
  const now = new Date().toISOString();
  const nextVersion = Number(existing?.version || 0) + 1;
  const history = Array.isArray(existing?.history) ? [...existing.history] : [];
  if (existing?.expenseIds?.length) {
    history.push({
      version: existing.version,
      expenseIds: normalizeExpenseIdSet(existing.expenseIds),
      exportedAt: existing.exportedAt || '',
      exportBatch: existing.exportBatch || '',
      rowCount: normalizeExpenseIdSet(existing.expenseIds).length,
    });
  }

  const item = {
    versionKey: ExpenseExportVersionsModel.buildExportVersionKey(targetCode, monthYear),
    employeeCode: targetCode,
    monthYear,
    version: nextVersion,
    expenseIds: latestExpenseIds,
    rowCount: latestExpenseIds.length,
    exportedAt: now,
    exportBatch: String(body?.exportBatch || '').trim() || `export-${now}`,
    exportedBy: String(authUser?.employeeCode || '').trim(),
    history: history.slice(-20),
    updatedAt: now,
  };

  const saved = await ExpenseExportVersionsModel.putExportVersion(item);
  return {
    employeeCode: targetCode,
    monthYear,
    version: saved.version,
    rowCount: saved.rowCount,
    expenseIds: saved.expenseIds,
    exportedAt: saved.exportedAt,
  };
};

/**
 * Mark expenses Exported or Skipped after a successful export (or intentional skip).
 * Status updates happen only when the client confirms Excel succeeded for Exported.
 */
export const markExpenseExportStatuses = async (body, authUser, effectiveRole) => {
  const status = String(body?.status ?? '').trim();
  if (status !== EXPENSE_EXPORT_STATUS.EXPORTED && status !== EXPENSE_EXPORT_STATUS.SKIPPED) {
    const err = new Error('status must be Exported or Skipped');
    err.statusCode = 400;
    throw err;
  }

  const ids = Array.isArray(body?.expenseIds)
    ? [...new Set(body.expenseIds.map((id) => String(id || '').trim()).filter(Boolean))]
    : [];
  if (ids.length === 0) {
    const err = new Error('expenseIds is required');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date().toISOString();
  const exportBatch =
    status === EXPENSE_EXPORT_STATUS.EXPORTED
      ? String(body?.exportBatch || '').trim() || `export-${now}`
      : '';
  const exportedMonth =
    status === EXPENSE_EXPORT_STATUS.EXPORTED ? String(body?.exportedMonth || '').trim() : '';
  const exportedYear =
    status === EXPENSE_EXPORT_STATUS.EXPORTED ? String(body?.exportedYear || '').trim() : '';

  const existingRows = await Promise.all(ids.map((expenseId) => ExpenseModel.getExpenseById(expenseId)));
  const updated = [];
  const updateJobs = [];

  for (let i = 0; i < ids.length; i += 1) {
    const expenseId = ids[i];
    const existing = existingRows[i];
    if (!existing) {
      const err = new Error(`Expense not found: ${expenseId}`);
      err.statusCode = 404;
      throw err;
    }

    if (
      !canAccessAllExpenseRecords(effectiveRole) &&
      !isOwnedByUser(existing, authUser)
    ) {
      const err = new Error('Forbidden');
      err.statusCode = 403;
      throw err;
    }

    if (!isApprovedExpense(existing)) {
      const err = new Error(`Expense ${expenseId} is not Approved`);
      err.statusCode = 400;
      throw err;
    }

    if (status === EXPENSE_EXPORT_STATUS.SKIPPED) {
      if (resolveExportStatus(existing) === EXPENSE_EXPORT_STATUS.EXPORTED) {
        continue;
      }
      if (resolveExportStatus(existing) === EXPENSE_EXPORT_STATUS.SKIPPED) {
        updated.push(enrichExpenseRow(existing));
        continue;
      }
    }

    const patch = {
      exportStatus: status,
      updatedAt: now,
      updated_at: now,
    };

    if (status === EXPENSE_EXPORT_STATUS.EXPORTED) {
      patch.exportedAt = now;
      patch.exportBatch = exportBatch;
      if (exportedMonth) patch.exportedMonth = exportedMonth;
      if (exportedYear) patch.exportedYear = exportedYear;
    }

    updateJobs.push(
      ExpenseModel.updateExpense(existing.expenseId, patch).then((row) => enrichExpenseRow(row)),
    );
  }

  if (updateJobs.length > 0) {
    const patched = await Promise.all(updateJobs);
    updated.push(...patched);
  }

  await logActivity({
    actorEmployeeCode: authUser?.employeeCode || '',
    actorName: authUser?.fullName || '',
    actorRole: authUser?.role || '',
    module: 'expenses',
    actionType: 'UPDATE',
    targetEntity: 'expense',
    targetId: ids.join(','),
    metadata: {
      action: status === EXPENSE_EXPORT_STATUS.EXPORTED ? 'export_mark_exported' : 'export_mark_skipped',
      count: updated.length,
      exportBatch: exportBatch || undefined,
    },
  });

  if (status === EXPENSE_EXPORT_STATUS.EXPORTED && updated.length > 0) {
    const owners = [
      ...new Set(
        updated
          .map((r) => String(r.created_by_employee_code || r.employeeCode || '').trim())
          .filter(Boolean),
      ),
    ];
    for (const owner of owners) {
      void ExpenseNotificationEmitters.emitExpenseExportCompleted(
        owner,
        exportBatch,
        authUser?.employeeCode,
      );
    }
  }

  return updated;
};

export const rejectExpense = async (expenseId, body, authUser, effectiveRole) => {
  assertCanModerateExpenseAudit(effectiveRole);
  const existing = await ExpenseModel.getExpenseById(expenseId);
  if (!existing) {
    const err = new Error('Expense not found');
    err.statusCode = 404;
    throw err;
  }

  const reason = String(body?.reason || body?.remarks || '').trim();
  const now = new Date().toISOString();
  const auditor = authUser?.fullName || authUser?.employeeCode || '';
  const patch = {
    approval_status: 'Rejected',
    auditStatus: 'Rejected',
    rejected_by: auditor,
    rejected_at: now,
    auditedBy: auditor,
    auditedAt: now,
    auditReason: reason,
    approval_comments: reason,
    approved_by: '',
    approved_at: '',
    updatedAt: now,
    updated_at: now,
  };

  const updated = await ExpenseModel.updateExpense(existing.expenseId, patch);
  await logActivity({
    actorEmployeeCode: authUser?.employeeCode || '',
    actorName: authUser?.fullName || '',
    actorRole: authUser?.role || '',
    module: 'expenses',
    actionType: 'UPDATE',
    targetEntity: 'expense',
    targetId: existing.expenseId,
    oldValue: {
      approval_status: existing.approval_status || existing.auditStatus || '',
    },
    newValue: {
      approval_status: 'Rejected',
      auditReason: reason,
    },
    metadata: {
      action: 'audit_reject',
      reason,
      description: 'Expense Rejected',
      ownerEmployeeCode: existing.created_by_employee_code || '',
      approvalRemark: reason,
    },
  });
  void ExpenseNotificationEmitters.emitExpenseRejected(updated, reason, authUser?.employeeCode);
  return enrichExpenseRow(updated);
};

export const getExpenseDocuments = async (expenseId, authUser = null, effectiveRole = 'User') => {
  try {
    if (!expenseId) {
      throw new Error('expenseId is required');
    }

    const expense = await ExpenseModel.getExpenseById(expenseId);
    if (!expense) {
      throw new Error('Expense not found');
    }
    const canonicalExpenseId = expense.expenseId;
    if (
      authUser &&
      !canAccessAllExpenseRecords(effectiveRole) &&
      !canViewExpenseForAudit(effectiveRole) &&
      !isOwnedByUser(expense, authUser)
    ) {
      const err = new Error('Forbidden');
      err.statusCode = 403;
      throw err;
    }

    log.info('Getting expense documents:', { routeOrClientId: expenseId, dynamoKey: canonicalExpenseId });
    return await ExpenseDocumentsModel.getDocumentsByExpenseId(canonicalExpenseId);
  } catch (error) {
    log.error('Error getting expense documents:', error);
    throw error;
  }
};


