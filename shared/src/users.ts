import { ROLES, hasAllSites, type Role } from './permissions.ts';
import { isValidMobile, normalizeMobile } from './validators.ts';

/**
 * HRMS login accounts (Cognito users). Role = Cognito group, sites = custom:sites.
 * Shared by the API (validation), the React Users screen and the CDK password policy.
 */

/** Cognito password policy (infra/lib/auth-stack.ts) – shown on the sign-in and account screens. */
export const PASSWORD_POLICY = {
  minLength: 10,
  requireLowercase: true,
  requireUppercase: true,
  requireDigits: true,
  requireSymbols: true,
  tempPasswordValidityDays: 3,
} as const;

export const PASSWORD_HINT = `At least ${PASSWORD_POLICY.minLength} characters with upper and lower case letters, a number and a symbol`;

/** Mirrors Cognito's policy so the form can warn before the round trip. */
export function passwordProblems(pw: string): string[] {
  const out: string[] = [];
  if (pw.length < PASSWORD_POLICY.minLength) out.push(`at least ${PASSWORD_POLICY.minLength} characters`);
  if (!/[a-z]/.test(pw)) out.push('a lower-case letter');
  if (!/[A-Z]/.test(pw)) out.push('an upper-case letter');
  if (!/\d/.test(pw)) out.push('a number');
  if (!/[^A-Za-z0-9]/.test(pw)) out.push('a symbol');
  return out;
}

/**
 * Cognito user status.
 * FORCE_CHANGE_PASSWORD = invited, has not signed in yet. RESET_REQUIRED = admin reset, waiting for the user.
 */
export type UserStatus = 'CONFIRMED' | 'FORCE_CHANGE_PASSWORD' | 'RESET_REQUIRED' | 'UNKNOWN';

export interface HrmsUser {
  /** Cognito sub (also the Cognito username, because the pool signs in by email). */
  sub: string;
  email: string;
  name: string;
  /** Indian mobile, 10 digits (Cognito phone_number as +91…). '' = not given yet (older logins). */
  phone: string;
  roles: Role[];
  /** Site codes; only meaningful when the user has a site-scoped role (Site HR). */
  sites: string[];
  enabled: boolean;
  /** Cognito only sends reset codes to a verified email. Logins made in the app are always verified. */
  emailVerified: boolean;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
}

export interface UserInput {
  email: string;
  name: string;
  phone: string;
  roles: Role[];
  sites: string[];
}

export const SITE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,19}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** 9876543210 → "+91 98765 43210"; '' stays ''. */
export const formatPhone = (p: string) => (p ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : '');
/** 10-digit mobile ↔ Cognito's E.164 phone_number. */
export const toE164 = (p: string) => `+91${p}`;
export const fromE164 = (p: string) => (p ? normalizeMobile(p) : '');

/** Mobile number rule shared by the Users form, My account and the API. */
export function validatePhone(raw: unknown): { phone?: string; error?: string } {
  const phone = typeof raw === 'string' ? normalizeMobile(raw) : '';
  if (!phone) return { error: 'Enter a mobile number' };
  if (!isValidMobile(phone)) return { error: 'Enter a 10-digit Indian mobile number' };
  return { phone };
}

export const normalizeEmail = (e: string) => e.trim().toLowerCase();
export const normalizeSites = (s: readonly string[]) => [...new Set(s.map((x) => x.trim().toUpperCase()).filter(Boolean))].sort();

/** True when the roles need a site list (no role that sees every site). */
export const needsSites = (roles: readonly Role[]) => roles.length > 0 && !hasAllSites(roles);

export type FieldErrors = Partial<Record<keyof UserInput, string>>;

/** Same rules in the form and the API. Returns the cleaned input or field errors. */
export function validateUserInput(
  raw: Partial<Record<keyof UserInput, unknown>>,
  opts: { partial?: boolean } = {},
): { value: Partial<UserInput>; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const value: Partial<UserInput> = {};
  const has = (k: keyof UserInput) => raw[k] !== undefined;

  if (has('email') || !opts.partial) {
    const email = typeof raw.email === 'string' ? normalizeEmail(raw.email) : '';
    if (!EMAIL_RE.test(email) || email.length > 254) errors.email = 'Enter a valid email address';
    else value.email = email;
  }
  if (has('name') || !opts.partial) {
    const name = typeof raw.name === 'string' ? raw.name.trim().replace(/\s+/g, ' ') : '';
    if (name.length < 2 || name.length > 80) errors.name = 'Name must be 2–80 characters';
    else value.name = name;
  }
  if (has('phone') || !opts.partial) {
    const p = validatePhone(raw.phone);
    if (p.error) errors.phone = p.error;
    else value.phone = p.phone;
  }
  if (has('roles') || !opts.partial) {
    const roles = Array.isArray(raw.roles) ? [...new Set(raw.roles.map(String))] : [];
    const bad = roles.filter((r) => !(ROLES as readonly string[]).includes(r));
    if (bad.length) errors.roles = `Unknown role: ${bad.join(', ')}`;
    else if (!roles.length) errors.roles = 'Pick at least one role';
    else value.roles = ROLES.filter((r) => roles.includes(r)); // stable order
  }
  if (has('sites') || !opts.partial) {
    const sites = Array.isArray(raw.sites) ? normalizeSites(raw.sites.map(String)) : [];
    const bad = sites.filter((s) => !SITE_CODE_RE.test(s));
    if (bad.length) errors.sites = `Site codes are 2–20 letters, digits or dashes: ${bad.join(', ')}`;
    else if (sites.length > 50) errors.sites = 'At most 50 sites';
    else value.sites = sites;
  }
  return { value, errors };
}

/** Site HR must have a site; roles that see every site keep no site list. */
export function finalSites(roles: readonly Role[], sites: readonly string[]): { sites: string[]; error?: string } {
  if (!needsSites(roles)) return { sites: [] };
  if (!sites.length) return { sites: [], error: 'Site HR needs at least one site' };
  return { sites: [...sites] };
}
