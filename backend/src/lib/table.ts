/**
 * One DynamoDB table per module (plan.md 3.2). Table names are `<TABLE_PREFIX>-<name>`,
 * e.g. ve-hrms-dev-employees. Shared by local initDb, the tests and infra/lib/hrms-stack.ts.
 *
 * The employee tables use plain attribute names as keys (one employee = one row in `employees`,
 * keyed by `id`; everything else about an employee is keyed by `employeeId`). The other modules
 * keep the generic pk/sk layout with typed prefixes. GSIs are sparse (only items that set the
 * attributes appear).
 */
export const GSI1 = { name: 'GSI1', pk: 'gsi1pk', sk: 'gsi1sk' } as const;
export const GSI2 = { name: 'GSI2', pk: 'gsi2pk', sk: 'gsi2sk' } as const;
export type Gsi = typeof GSI1 | typeof GSI2;

export interface TableDef {
  /** table name after the prefix */
  name: string;
  pk: string;
  sk?: string;
  gsis: readonly Gsi[];
}

export const MODULE_TABLES = {
  /** One row per employee with every current detail (name, birth date, PAN, Aadhaar (encrypted + masked),
   *  bank, nominee, site, shift, status …). GSI1 = by status, GSI2 = by site. */
  employees: { name: 'employees', pk: 'id', gsis: [GSI1, GSI2] },
  /** Activity log per employee: created, submitted, approved, edited, shift changed, exited … (newest last). */
  employeeActivity: { name: 'employee-activity', pk: 'employeeId', sk: 'id', gsis: [] },
  /** Work history per employee: earlier service periods (SERVICE#nnn) and shift assignments (SHIFT#nnn), oldest first. */
  employeeWorkHistory: { name: 'employee-work-history', pk: 'employeeId', sk: 'entry', gsis: [] },
  /** An employee's other papers (bond, salary agreement …). */
  employeeDocuments: { name: 'employee-documents', pk: 'employeeId', sk: 'id', gsis: [] },
  /** Scheduled exits waiting for their date (lib/exits.ts). */
  employeeExits: { name: 'employee-exits', pk: 'employeeId', sk: 'date', gsis: [] },
  /** Sites (one row per site code). */
  sites: { name: 'sites', pk: 'code', gsis: [] },
  /** Licences, POs, policies … per site. */
  siteDocuments: { name: 'site-documents', pk: 'siteCode', sk: 'id', gsis: [] },
  /** Shifts per site with their dated timing revisions (one row per shift). */
  shifts: { name: 'shifts', pk: 'id', gsis: [] },
  /** Biometric devices (one row per serial number). */
  devices: { name: 'devices', pk: 'serial', gsis: [] },
  /** Uniqueness guards for Aadhaar / PAN / UIN (UNQ#) and the group-wide UIN counter (COUNTER#). */
  registry: { name: 'registry', pk: 'pk', sk: 'sk', gsis: [] },
  /** The smaller lists: contractors, designations, holidays (MASTER#<KIND> / <id>). */
  masters: { name: 'masters', pk: 'pk', sk: 'sk', gsis: [] },
  /** Attendance rules and statutory rates (SETTINGS). */
  settings: { name: 'settings', pk: 'pk', sk: 'sk', gsis: [] },
  /** Sign-in sessions (SESSION#) and, with AUTH_MODE=dev only, the stand-in user directory (DEVUSER#, DEVEMAIL#).
   *  GSI1 = all dev users. */
  users: { name: 'users', pk: 'pk', sk: 'sk', gsis: [GSI1] },
  /** Audit trail by IST day (AUDIT#). GSI1 = by record, GSI2 = by user. */
  audit: { name: 'audit', pk: 'pk', sk: 'sk', gsis: [GSI1, GSI2] },
} as const satisfies Record<string, TableDef>;

export type ModuleTable = keyof typeof MODULE_TABLES;
export const MODULES = Object.keys(MODULE_TABLES) as ModuleTable[];

export const tableName = (prefix: string, module: ModuleTable) => `${prefix}-${MODULE_TABLES[module].name}`;

/** Which table each key belongs to is noted per entry. */
export const key = {
  /** employees */
  employee: (id: string) => ({ id }),
  /** employeeActivity: `at` first so entries sort by time */
  activity: (employeeId: string, at: string, n: string) => ({ employeeId, id: `${at}#${n}` }),
  /** employeeWorkHistory: position in the list, so the order is kept */
  workHistory: (employeeId: string, kind: 'SERVICE' | 'SHIFT', index: number) => ({ employeeId, entry: `${kind}#${String(index).padStart(3, '0')}` }),
  /** employeeDocuments */
  employeeDoc: (employeeId: string, docId: string) => ({ employeeId, id: docId }),
  /** employeeExits */
  exit: (employeeId: string, date: string) => ({ employeeId, date }),
  /** audit */
  audit: (date: string, ts: string, id: string) => ({ pk: `AUDIT#${date}`, sk: `${ts}#${id}` }),
  /** users. Tokens issued before `revokedAt` are refused (role change, disable, forced sign-out). */
  session: (sub: string) => ({ pk: `SESSION#${sub}`, sk: 'REVOKED' }),
  /** masters (contractors, designations, holidays): one partition per list, small enough to read whole. */
  master: (kind: string, id: string) => ({ pk: `MASTER#${kind.toUpperCase()}`, sk: id }),
  /** shifts */
  shift: (id: string) => ({ id }),
  /**
   * registry: the old group-wide UIN counter (plan.md 2.1a, until 09 Dec 2026). Only read once, when
   * the company list is first written: VE carries on from it.
   */
  serial: () => ({ pk: 'COUNTER#UIN', sk: 'COUNTER' }),
  /** registry: one item per group company, holding its name and its own employee-number counter. */
  company: (code: string) => ({ pk: 'COMPANY', sk: code }),
  /** settings */
  attendanceRules: () => ({ pk: 'SETTINGS', sk: 'ATTENDANCE' }),
  /** settings */
  statutory: (effectiveFrom: string) => ({ pk: 'SETTINGS', sk: `STATUTORY#${effectiveFrom}` }),
  /** registry: one item per Aadhaar (HMAC), PAN (HMAC) and issued UIN. */
  guard: (kind: 'AADHAAR' | 'PAN' | 'UIN', value: string) => ({ pk: `UNQ#${kind}#${value}`, sk: 'UNQ' }),
  /** siteDocuments */
  siteDoc: (siteCode: string, id: string) => ({ siteCode, id }),
  /** users, AUTH_MODE=dev only: stand-in for the Cognito user directory. */
  devUser: (sub: string) => ({ pk: `DEVUSER#${sub}`, sk: 'PROFILE' }),
  /** users, AUTH_MODE=dev only: one item per email, so two dev users can't share one. */
  devEmail: (email: string) => ({ pk: `DEVEMAIL#${email}`, sk: 'EMAIL' }),
};
