import type { Permission } from './permissions.ts';

/**
 * Single source of truth for REST routes.
 * - backend router dispatches on these
 * - infra creates one explicit API Gateway resource per path (no {proxy+}),
 *   so per-route gateway checks can be switched on later (plan.md 1.1a)
 * access: 'public' = no token; 'auth' = any signed-in user; otherwise a permission.
 */
export type RouteAccess = 'public' | 'auth' | Permission;
export interface RouteDef {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  access: RouteAccess;
}

export const API_ROUTES = [
  { method: 'GET', path: '/api/health', access: 'public' },
  { method: 'GET', path: '/api/me', access: 'auth' },
  // My account: everyone can read their own login and change their mobile number
  { method: 'GET', path: '/api/account', access: 'auth' },
  { method: 'PUT', path: '/api/account', access: 'auth' },
  { method: 'GET', path: '/api/audit', access: 'audit.view' },

  // User management (Cognito users + groups) – Super Admin
  { method: 'GET', path: '/api/users', access: 'user.manage' },
  { method: 'POST', path: '/api/users', access: 'user.manage' },
  { method: 'GET', path: '/api/users/{sub}', access: 'user.manage' },
  { method: 'PATCH', path: '/api/users/{sub}', access: 'user.manage' },
  { method: 'POST', path: '/api/users/{sub}/disable', access: 'user.manage' },
  { method: 'POST', path: '/api/users/{sub}/enable', access: 'user.manage' },
  { method: 'POST', path: '/api/users/{sub}/reset-password', access: 'user.manage' },

  // Masters (Phase 2). Reading is open to every signed-in user – forms need the lists.
  { method: 'GET', path: '/api/sites', access: 'auth' },
  { method: 'POST', path: '/api/sites', access: 'site.manage' },
  { method: 'PUT', path: '/api/sites/{id}', access: 'site.manage' },
  { method: 'GET', path: '/api/sites/{id}/overview', access: 'site.view' },
  { method: 'GET', path: '/api/sites/{id}/documents', access: 'site.view' },
  { method: 'POST', path: '/api/sites/{id}/documents', access: 'site.docs' },
  { method: 'PUT', path: '/api/sites/{id}/documents/{docId}', access: 'site.docs' },
  { method: 'GET', path: '/api/sites/{id}/documents/{docId}', access: 'site.view' },
  { method: 'DELETE', path: '/api/sites/{id}/documents/{docId}', access: 'site.docs' },
  { method: 'POST', path: '/api/sites/{id}/documents/{docId}/rotate', access: 'site.docs' },
  { method: 'PUT', path: '/api/sites/{id}/documents/{docId}/rotate', access: 'site.docs' },
  { method: 'GET', path: '/api/devices', access: 'auth' },
  { method: 'POST', path: '/api/devices', access: 'site.manage' },
  { method: 'PUT', path: '/api/devices/{id}', access: 'site.manage' },
  { method: 'GET', path: '/api/shifts', access: 'auth' },
  { method: 'POST', path: '/api/shifts', access: 'site.manage' },
  { method: 'PUT', path: '/api/shifts/{id}', access: 'site.manage' },
  { method: 'POST', path: '/api/shifts/{id}/versions', access: 'site.manage' },
  { method: 'PUT', path: '/api/shifts/{id}/versions/{date}', access: 'site.manage' },
  { method: 'DELETE', path: '/api/shifts/{id}/versions/{date}', access: 'site.manage' },
  { method: 'POST', path: '/api/shifts/import', access: 'site.manage' },
  { method: 'GET', path: '/api/contractors', access: 'auth' },
  { method: 'POST', path: '/api/contractors', access: 'master.manage' },
  { method: 'PUT', path: '/api/contractors/{id}', access: 'master.manage' },
  { method: 'GET', path: '/api/designations', access: 'auth' },
  { method: 'POST', path: '/api/designations', access: 'master.manage' },
  { method: 'PUT', path: '/api/designations/{id}', access: 'master.manage' },
  { method: 'GET', path: '/api/holidays', access: 'auth' },
  { method: 'POST', path: '/api/holidays', access: 'master.manage' },
  { method: 'PUT', path: '/api/holidays/{id}', access: 'master.manage' },
  { method: 'DELETE', path: '/api/holidays/{id}', access: 'master.manage' },

  // Employees – registration, KYC and approval (Phase 3)
  { method: 'GET', path: '/api/employees', access: 'employee.view' },
  { method: 'POST', path: '/api/employees', access: 'employee.create' },
  // exited employees coming back (a shutdown crew): same record and GP number, new certificates
  { method: 'POST', path: '/api/employees/rejoin', access: 'employee.create' },
  { method: 'POST', path: '/api/employees/{id}/rejoin/cancel', access: 'employee.edit' },
  // Excel export of the filtered list (09 Dec 2026) – before {id} so it is not read as an employee id
  { method: 'GET', path: '/api/employees/export', access: 'employee.view' },
  { method: 'GET', path: '/api/employees/{id}', access: 'employee.view' },
  { method: 'PUT', path: '/api/employees/{id}', access: 'employee.edit' },
  { method: 'DELETE', path: '/api/employees/{id}', access: 'employee.edit' },
  { method: 'GET', path: '/api/employees/{id}/pii', access: 'pii.reveal' },
  { method: 'GET', path: '/api/employees/{id}/history', access: 'employee.view' },
  { method: 'POST', path: '/api/employees/{id}/consent', access: 'employee.edit' },
  { method: 'POST', path: '/api/employees/{id}/documents', access: 'document.upload' },
  { method: 'PUT', path: '/api/employees/{id}/documents/{doc}', access: 'document.upload' },
  { method: 'GET', path: '/api/employees/{id}/documents/{doc}', access: 'document.view' },
  // remove an optional KYC document (PAN card, passport, nominee's Aadhaar) uploaded by mistake
  { method: 'DELETE', path: '/api/employees/{id}/documents/{doc}', access: 'document.upload' },
  // rotate a document image and save it (Site HR, Super Admin, HO's KYC checkers – checked in the handler)
  { method: 'POST', path: '/api/employees/{id}/documents/{doc}/rotate', access: 'document.view' },
  { method: 'PUT', path: '/api/employees/{id}/documents/{doc}/rotate', access: 'document.view' },
  // other papers (bond, salary agreement …), any number, any status
  { method: 'GET', path: '/api/employees/{id}/other-documents', access: 'document.view' },
  { method: 'POST', path: '/api/employees/{id}/other-documents', access: 'document.upload' },
  { method: 'PUT', path: '/api/employees/{id}/other-documents/{docId}', access: 'document.upload' },
  { method: 'GET', path: '/api/employees/{id}/other-documents/{docId}', access: 'document.view' },
  { method: 'DELETE', path: '/api/employees/{id}/other-documents/{docId}', access: 'document.upload' },
  { method: 'POST', path: '/api/employees/{id}/other-documents/{docId}/rotate', access: 'document.view' },
  { method: 'PUT', path: '/api/employees/{id}/other-documents/{docId}/rotate', access: 'document.view' },
  { method: 'POST', path: '/api/employees/{id}/submit', access: 'employee.submit' },
  { method: 'POST', path: '/api/employees/{id}/approve', access: 'kyc.approve' },
  { method: 'POST', path: '/api/employees/{id}/reject', access: 'kyc.approve' },
  { method: 'POST', path: '/api/employees/{id}/exit', access: 'employee.edit' },
  { method: 'DELETE', path: '/api/employees/{id}/exit', access: 'employee.edit' },
  { method: 'POST', path: '/api/employees/{id}/shift', access: 'employee.edit' },
  // change requests for approved employees (Site HR asks, HO decides)
  { method: 'GET', path: '/api/change-requests', access: 'employee.view' },
  { method: 'PUT', path: '/api/employees/{id}/change-request', access: 'employee.edit' },
  { method: 'DELETE', path: '/api/employees/{id}/change-request', access: 'employee.edit' },
  { method: 'POST', path: '/api/employees/{id}/change-request/submit', access: 'employee.edit' },
  { method: 'POST', path: '/api/employees/{id}/change-request/documents', access: 'document.upload' },
  { method: 'PUT', path: '/api/employees/{id}/change-request/documents/{doc}', access: 'document.upload' },
  { method: 'GET', path: '/api/employees/{id}/change-request/documents/{doc}', access: 'document.view' },
  { method: 'POST', path: '/api/employees/{id}/change-request/approve', access: 'employee.change.approve' },
  { method: 'POST', path: '/api/employees/{id}/change-request/reject', access: 'employee.change.approve' },
  { method: 'GET', path: '/api/dashboard', access: 'employee.view' },

  // Settings (Phase 2)
  // Group companies, each with its own employee-number series (09 Dec 2026 – replaces /api/settings/serial)
  { method: 'GET', path: '/api/companies', access: 'auth' },
  { method: 'POST', path: '/api/companies', access: 'serial.manage' },
  { method: 'GET', path: '/api/companies/log', access: 'serial.manage' },
  { method: 'PUT', path: '/api/companies/{code}', access: 'serial.manage' },
  { method: 'GET', path: '/api/settings/attendance', access: 'auth' },
  { method: 'PUT', path: '/api/settings/attendance', access: 'settings.manage' },
  { method: 'GET', path: '/api/settings/statutory', access: 'auth' },
  { method: 'POST', path: '/api/settings/statutory', access: 'settings.manage' },
  { method: 'DELETE', path: '/api/settings/statutory/{id}', access: 'settings.manage' },
] as const satisfies readonly RouteDef[];

export type ApiRoute = (typeof API_ROUTES)[number];
/** "METHOD /path" for each route (distributes per route, not methods × paths). */
export type RouteKey = ApiRoute extends infer R ? (R extends ApiRoute ? `${R['method']} ${R['path']}` : never) : never;

/** Matches a concrete path to a template like /api/employees/{id}. */
export function matchPath(template: string, path: string): Record<string, string> | null {
  const t = template.split('/').filter(Boolean);
  const p = path.split('/').filter(Boolean);
  if (t.length !== p.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < t.length; i++) {
    const seg = t[i];
    if (seg.startsWith('{') && seg.endsWith('}')) params[seg.slice(1, -1)] = decodeURIComponent(p[i]);
    else if (seg !== p[i]) return null;
  }
  return params;
}
