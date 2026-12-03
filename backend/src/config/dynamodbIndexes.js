/**
 * Global Secondary Index definitions for DynamoDB tables.
 * Run `node scripts/ensure-dynamodb-gsis.js` once per environment to create indexes.
 */

export const ENTITY_TYPE_OPPORTUNITY = 'OPPORTUNITY';
export const ENTITY_TYPE_EXPENSE = 'EXPENSE';
export const ENTITY_TYPE_EMPLOYEE = 'EMPLOYEE';

export const GSI_NAMES = {
  EMPLOYEE_CODE: 'GSI_EmployeeCode',
  EMPLOYEE_ENTITY_CREATED: 'GSI_EntityCreated',
  SALES_OWNER_UPDATED: 'GSI_OwnerUpdated',
  SALES_ENTITY_UPDATED: 'GSI_EntityUpdated',
  PURCHASE_HEADER: 'GSI_PurchaseHeader',
  EXPENSE_EMPLOYEE_UPDATED: 'GSI_EmployeeUpdated',
  DAILY_PLANNER_EMPLOYEE_DATE: 'GSI_EmployeeDate',
  DAILY_PLANNER_MANAGER_CODE: 'GSI_ManagerCode',
  /** Same index shape as Daily Planner; lives on PayrollTeamMappings only. */
  PAYROLL_MANAGER_CODE: 'GSI_ManagerCode',
  /** Payroll leave requests by employee. */
  PAYROLL_LEAVE_EMPLOYEE_CODE: 'GSI_EmployeeCode',
  /** Payroll attendance days by employee + date. */
  PAYROLL_ATTENDANCE_EMPLOYEE_DATE: 'GSI_EmployeeDate',
  /** Payroll attendance days by manager-month scope. */
  PAYROLL_ATTENDANCE_MANAGER_MONTH: 'GSI_ManagerMonth',
  DAILY_PLANNER_EMPLOYEE_PLANNING: 'GSI_EmployeePlanning',
  /** Managed Daily Planner projects list (HASH managedListKey = "MANAGED"). */
  DAILY_PLANNER_PROJECTS_MANAGED: 'GSI_ManagedList',
  NOTIFICATION_RECIPIENT_CREATED: 'GSI_RecipientCreated',
  AUDIT_ENTITY_PERFORMED: 'GSI_EntityPerformedAt',
  AUDIT_MODULE_PERFORMED: 'GSI_ModulePerformedAt',
  AUDIT_EMPLOYEE_PERFORMED: 'GSI_EmployeePerformedAt',
};

/** Index definitions passed to UpdateTable */
export const TABLE_GSI_DEFINITIONS = {
  EmployeeMaster: {
    tableEnv: 'DYNAMODB_TABLE_EMPLOYEE_MASTER',
    defaultName: 'EmployeeMaster',
    attributeDefinitions: [
      { AttributeName: 'employeeId', AttributeType: 'S' },
      { AttributeName: 'employeeCode', AttributeType: 'S' },
      { AttributeName: 'entityType', AttributeType: 'S' },
      { AttributeName: 'createdAt', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.EMPLOYEE_CODE,
        KeySchema: [{ AttributeName: 'employeeCode', KeyType: 'HASH' }],
        Projection: { ProjectionType: 'ALL' },
      },
      {
        IndexName: GSI_NAMES.EMPLOYEE_ENTITY_CREATED,
        KeySchema: [
          { AttributeName: 'entityType', KeyType: 'HASH' },
          { AttributeName: 'createdAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  SalesForecasts: {
    tableEnv: 'DYNAMODB_TABLE_SALES_FORECASTS',
    defaultName: 'SalesForecasts',
    attributeDefinitions: [
      { AttributeName: 'forecastId', AttributeType: 'S' },
      { AttributeName: 'ownerEmployeeCode', AttributeType: 'S' },
      { AttributeName: 'updatedAt', AttributeType: 'S' },
      { AttributeName: 'entityType', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.SALES_OWNER_UPDATED,
        KeySchema: [
          { AttributeName: 'ownerEmployeeCode', KeyType: 'HASH' },
          { AttributeName: 'updatedAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
      {
        IndexName: GSI_NAMES.SALES_ENTITY_UPDATED,
        KeySchema: [
          { AttributeName: 'entityType', KeyType: 'HASH' },
          { AttributeName: 'updatedAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  PurchaseLineItems: {
    tableEnv: 'DYNAMODB_TABLE_PURCHASE_LINE_ITEMS',
    defaultName: 'PurchaseLineItems',
    attributeDefinitions: [
      { AttributeName: 'purchaseLineItemId', AttributeType: 'S' },
      { AttributeName: 'purchaseHeaderId', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.PURCHASE_HEADER,
        KeySchema: [
          { AttributeName: 'purchaseHeaderId', KeyType: 'HASH' },
          { AttributeName: 'purchaseLineItemId', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  Expenses: {
    tableEnv: 'DYNAMODB_TABLE_EXPENSES',
    defaultName: 'Expenses',
    attributeDefinitions: [
      { AttributeName: 'expenseId', AttributeType: 'S' },
      { AttributeName: 'created_by_employee_code', AttributeType: 'S' },
      { AttributeName: 'updatedAt', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.EXPENSE_EMPLOYEE_UPDATED,
        KeySchema: [
          { AttributeName: 'created_by_employee_code', KeyType: 'HASH' },
          { AttributeName: 'updatedAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  DailyPlannerTasks: {
    tableEnv: 'DYNAMODB_TABLE_DAILY_PLANNER_TASKS',
    defaultName: 'DailyPlannerTasks',
    attributeDefinitions: [
      { AttributeName: 'plannerTaskId', AttributeType: 'S' },
      { AttributeName: 'employeeCode', AttributeType: 'S' },
      { AttributeName: 'date', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.DAILY_PLANNER_EMPLOYEE_DATE,
        KeySchema: [
          { AttributeName: 'employeeCode', KeyType: 'HASH' },
          { AttributeName: 'date', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  DailyPlannerTeamMappings: {
    tableEnv: 'DYNAMODB_TABLE_DAILY_PLANNER_TEAM_MAPPINGS',
    defaultName: 'DailyPlannerTeamMappings',
    attributeDefinitions: [
      { AttributeName: 'mappingId', AttributeType: 'S' },
      { AttributeName: 'managerCode', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.DAILY_PLANNER_MANAGER_CODE,
        KeySchema: [{ AttributeName: 'managerCode', KeyType: 'HASH' }],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  /**
   * Payroll-only manager ↔ employee mappings.
   * Completely separate from DailyPlannerTeamMappings — never share rows.
   */
  PayrollTeamMappings: {
    tableEnv: 'DYNAMODB_TABLE_PAYROLL_TEAM_MAPPINGS',
    defaultName: 'PayrollTeamMappings',
    attributeDefinitions: [
      { AttributeName: 'mappingId', AttributeType: 'S' },
      { AttributeName: 'managerCode', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.PAYROLL_MANAGER_CODE,
        KeySchema: [{ AttributeName: 'managerCode', KeyType: 'HASH' }],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  PayrollLeaveRequests: {
    tableEnv: 'DYNAMODB_TABLE_PAYROLL_LEAVE_REQUESTS',
    defaultName: 'PayrollLeaveRequests',
    attributeDefinitions: [
      { AttributeName: 'leaveRequestId', AttributeType: 'S' },
      { AttributeName: 'employeeCode', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.PAYROLL_LEAVE_EMPLOYEE_CODE,
        KeySchema: [{ AttributeName: 'employeeCode', KeyType: 'HASH' }],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  /**
   * Payroll attendance month batch (import + finalization header).
   * PK monthRecordId = managerCode#YYYY-MM (idempotent per reporting person/month).
   */
  PayrollAttendanceMonths: {
    tableEnv: 'DYNAMODB_TABLE_PAYROLL_ATTENDANCE_MONTHS',
    defaultName: 'PayrollAttendanceMonths',
    attributeDefinitions: [{ AttributeName: 'monthRecordId', AttributeType: 'S' }],
    globalSecondaryIndexes: [],
  },
  /**
   * Payroll attendance day rows (one employee + date under a reporting-person month).
   */
  PayrollAttendanceDays: {
    tableEnv: 'DYNAMODB_TABLE_PAYROLL_ATTENDANCE_DAYS',
    defaultName: 'PayrollAttendanceDays',
    attributeDefinitions: [
      { AttributeName: 'attendanceId', AttributeType: 'S' },
      { AttributeName: 'employeeCode', AttributeType: 'S' },
      { AttributeName: 'attendanceDate', AttributeType: 'S' },
      { AttributeName: 'managerMonthKey', AttributeType: 'S' },
      { AttributeName: 'employeeDateKey', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.PAYROLL_ATTENDANCE_EMPLOYEE_DATE,
        KeySchema: [
          { AttributeName: 'employeeCode', KeyType: 'HASH' },
          { AttributeName: 'attendanceDate', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
      {
        IndexName: GSI_NAMES.PAYROLL_ATTENDANCE_MANAGER_MONTH,
        KeySchema: [
          { AttributeName: 'managerMonthKey', KeyType: 'HASH' },
          { AttributeName: 'employeeDateKey', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  DailyPlannerPlanning: {
    tableEnv: 'DYNAMODB_TABLE_DAILY_PLANNER_PLANNING',
    defaultName: 'DailyPlannerPlanning',
    attributeDefinitions: [
      { AttributeName: 'planningRecordId', AttributeType: 'S' },
      { AttributeName: 'employeeCode', AttributeType: 'S' },
      { AttributeName: 'recordKey', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.DAILY_PLANNER_EMPLOYEE_PLANNING,
        KeySchema: [
          { AttributeName: 'employeeCode', KeyType: 'HASH' },
          { AttributeName: 'recordKey', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  DailyPlannerProjects: {
    tableEnv: 'DYNAMODB_TABLE_DAILY_PLANNER_PROJECTS',
    defaultName: 'DailyPlannerProjects',
    attributeDefinitions: [
      { AttributeName: 'projectKey', AttributeType: 'S' },
      { AttributeName: 'managedListKey', AttributeType: 'S' },
      { AttributeName: 'updatedAt', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.DAILY_PLANNER_PROJECTS_MANAGED,
        KeySchema: [
          { AttributeName: 'managedListKey', KeyType: 'HASH' },
          { AttributeName: 'updatedAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  DailyPlannerProjectObservations: {
    tableEnv: 'DYNAMODB_TABLE_DAILY_PLANNER_PROJECT_OBSERVATIONS',
    defaultName: 'DailyPlannerProjectObservations',
    // Table primary key: HASH projectKey, RANGE observationId (no GSIs)
    attributeDefinitions: [
      { AttributeName: 'projectKey', AttributeType: 'S' },
      { AttributeName: 'observationId', AttributeType: 'S' },
    ],
    rangeKeyAttribute: 'observationId',
    globalSecondaryIndexes: [],
  },
  Notifications: {
    tableEnv: 'DYNAMODB_TABLE_NOTIFICATIONS',
    defaultName: 'Notifications',
    attributeDefinitions: [
      { AttributeName: 'notificationId', AttributeType: 'S' },
      { AttributeName: 'recipientEmployeeCode', AttributeType: 'S' },
      { AttributeName: 'createdAt', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.NOTIFICATION_RECIPIENT_CREATED,
        KeySchema: [
          { AttributeName: 'recipientEmployeeCode', KeyType: 'HASH' },
          { AttributeName: 'createdAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
  AuditTrail: {
    tableEnv: 'DYNAMODB_TABLE_AUDIT_TRAIL',
    defaultName: 'AuditTrail',
    attributeDefinitions: [
      { AttributeName: 'auditId', AttributeType: 'S' },
      { AttributeName: 'entityKey', AttributeType: 'S' },
      { AttributeName: 'module', AttributeType: 'S' },
      { AttributeName: 'employeeCode', AttributeType: 'S' },
      { AttributeName: 'performedAt', AttributeType: 'S' },
    ],
    globalSecondaryIndexes: [
      {
        IndexName: GSI_NAMES.AUDIT_ENTITY_PERFORMED,
        KeySchema: [
          { AttributeName: 'entityKey', KeyType: 'HASH' },
          { AttributeName: 'performedAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
      {
        IndexName: GSI_NAMES.AUDIT_MODULE_PERFORMED,
        KeySchema: [
          { AttributeName: 'module', KeyType: 'HASH' },
          { AttributeName: 'performedAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
      {
        IndexName: GSI_NAMES.AUDIT_EMPLOYEE_PERFORMED,
        KeySchema: [
          { AttributeName: 'employeeCode', KeyType: 'HASH' },
          { AttributeName: 'performedAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
};
