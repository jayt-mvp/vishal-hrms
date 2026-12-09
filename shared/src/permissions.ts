/**
 * Roles (Cognito groups) and the permission matrix from plan.md 1.1.
 * The API checks permissions, never role names, so changing what a role
 * can do means editing ROLE_PERMISSIONS only.
 */
export const ROLES = ['SITE_HR', 'HO_TEAM', 'HO_HR_ADMIN', 'SUPER_ADMIN', 'SALARY'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  SITE_HR: 'Site HR',
  HO_TEAM: 'HO Team',
  HO_HR_ADMIN: 'HO HR / Admin',
  SUPER_ADMIN: 'Super Admin',
  SALARY: 'Salary Section',
};

/** What each role is for (plan.md 1, user hierarchy). Shown when assigning roles. */
export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  SITE_HR: 'Registers employees and uploads documents for their own sites',
  HO_TEAM: 'Verifies KYC and approves or rejects registrations',
  HO_HR_ADMIN: 'Monitors attendance and generates reports for all sites',
  SUPER_ADMIN: 'Manages the system, users, sites and the serial number',
  SALARY: 'Runs payroll and salary reports',
};

/** Cognito group precedence (lower wins when a user is in several groups). */
export const ROLE_PRECEDENCE: Record<Role, number> = {
  SUPER_ADMIN: 0,
  HO_HR_ADMIN: 10,
  HO_TEAM: 20,
  SALARY: 30,
  SITE_HR: 40,
};

export const PERMISSIONS = [
  'employee.view',
  'employee.create',
  'employee.edit',
  'employee.submit',
  /** correct details / documents of an approved or active employee (Super Admin; 03 Dec 2026) */
  'employee.correct',
  /** remove an exited employee from every list (record kept for statutory retention; Super Admin; 03 Dec 2026) */
  'employee.delete',
  /** approve / reject Site HR's change requests for approved employees */
  'employee.change.approve',
  'document.upload',
  'document.view',
  'kyc.verify',
  'kyc.approve',
  'pii.reveal',
  'biometric.map',
  'attendance.view',
  'attendance.manual',
  'attendance.sync',
  'report.view',
  'report.kyc',
  'payroll.view',
  'payroll.run',
  'site.view',
  'site.docs',
  'site.manage',
  'master.manage',
  'user.manage',
  'serial.manage',
  'settings.manage',
  'audit.view',
  /** browse the documents bucket directly (Storage page, identity pool – Super Admin only; 08 Dec 2026) */
  'storage.browse',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const SITE_HR: Permission[] = [
  'employee.view',
  'employee.create',
  'employee.edit',
  'employee.submit',
  'document.upload',
  'document.view',
  'pii.reveal', // own sites only; audited (03 Dec 2026)
  'biometric.map',
  'attendance.view',
  'attendance.manual',
  'attendance.sync',
  'report.view',
  'site.view',
  'site.docs',
];

const HO_TEAM: Permission[] = [
  'employee.view',
  'employee.change.approve',
  'document.view',
  'kyc.verify',
  'kyc.approve',
  'pii.reveal',
  'report.kyc',
  'site.view',
];

const HO_HR_ADMIN: Permission[] = [
  'employee.view',
  'employee.change.approve',
  'document.view',
  'pii.reveal', // audited (03 Dec 2026)
  'kyc.verify',
  'biometric.map',
  'attendance.view',
  'attendance.manual',
  'attendance.sync',
  'report.view',
  'report.kyc',
  'payroll.view',
  'audit.view',
  'site.view',
  'site.docs',
];

const SALARY: Permission[] = ['employee.view', 'attendance.view', 'report.view', 'payroll.view', 'payroll.run', 'site.view'];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  SITE_HR,
  HO_TEAM,
  HO_HR_ADMIN,
  SALARY,
  SUPER_ADMIN: PERMISSIONS, // everything
};

/** Roles that see every site. Site HR is limited to the sites on their user record. */
export const ALL_SITES_ROLES: readonly Role[] = ['HO_TEAM', 'HO_HR_ADMIN', 'SUPER_ADMIN', 'SALARY'];

export function toRoles(groups: readonly string[] | undefined): Role[] {
  return (groups ?? []).filter((g): g is Role => (ROLES as readonly string[]).includes(g));
}

/**
 * Drafts are Site HR's work in progress (09 Dec 2026): only Site HR sees them in lists, counts and the
 * dashboard. HO Team, HO HR, Salary and the Super Admin see a registration once it is submitted.
 */
export const seesDrafts = (roles: readonly Role[]) => roles.includes('SITE_HR');

export function permissionsFor(roles: readonly Role[]): Permission[] {
  const set = new Set<Permission>();
  for (const r of roles) for (const p of ROLE_PERMISSIONS[r]) set.add(p);
  return PERMISSIONS.filter((p) => set.has(p));
}

export function hasAllSites(roles: readonly Role[]): boolean {
  return roles.some((r) => ALL_SITES_ROLES.includes(r));
}
