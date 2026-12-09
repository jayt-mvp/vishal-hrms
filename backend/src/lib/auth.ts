import type { APIGatewayProxyEvent } from 'aws-lambda';
import { hasAllSites, permissionsFor, toRoles, type Permission, type Role } from '@hrms/shared';
import { config, inLambda } from './config.ts';
import { HttpError, forbidden } from './http.ts';
import { directory } from './directory.ts';
import { issuedAtSeconds, revokedAt } from './sessions.ts';

export interface AuthUser {
  sub: string;
  email: string;
  name: string;
  roles: Role[];
  permissions: Permission[];
  /** Site codes this user may act on. Ignored when allSites is true. */
  sites: string[];
  allSites: boolean;
}

/** Cognito groups arrive in REST API claims as "A,B" or "[A B]". */
function splitList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v !== 'string') return [];
  return v.replace(/^\[|\]$/g, '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
}

function build(sub: string, email: string, name: string, groups: string[], sites: string[]): AuthUser {
  const roles = toRoles(groups);
  if (!roles.length) throw forbidden('Your account has no HRMS role assigned. Contact the Super Admin.');
  return { sub, email, name, roles, permissions: permissionsFor(roles), sites, allSites: hasAllSites(roles) };
}

/** Resolves the caller from the API Gateway Cognito authorizer, or the dev sign-in header locally. */
export async function userFromEvent(event: APIGatewayProxyEvent, headers: Record<string, string>): Promise<AuthUser> {
  if (config.authMode === 'dev' && !inLambda) {
    // Dev sign-in sends only the user id; role and sites are read from the local directory
    // on every request, exactly like Cognito groups would be.
    const sub = headers['x-dev-user'];
    if (!sub) throw new HttpError(401, 'unauthenticated', 'Sign in required');
    const u = await directory().get(sub);
    if (!u) throw new HttpError(401, 'unauthenticated', 'Unknown user – sign in again');
    if (!u.enabled) throw new HttpError(401, 'account_disabled', 'Your account has been disabled');
    return build(u.sub, u.email, u.name, u.roles, u.sites);
  }

  const claims = event.requestContext.authorizer?.claims as Record<string, unknown> | undefined;
  if (!claims?.sub) throw new HttpError(401, 'unauthenticated', 'Sign in required');
  // The gateway authorizer also accepts access tokens; only ID tokens carry email and custom:sites.
  if (claims.token_use !== 'id') throw new HttpError(401, 'unauthenticated', 'Send the Cognito ID token');
  const sub = String(claims.sub);
  const revoked = await revokedAt(sub);
  if (revoked && issuedAtSeconds(claims.iat) < Math.floor(revoked / 1000)) {
    throw new HttpError(401, 'session_revoked', 'Your access was changed by an administrator. Please sign in again.');
  }
  return build(
    sub,
    String(claims.email ?? ''),
    String(claims.name ?? claims.email ?? ''),
    splitList(claims['cognito:groups']),
    splitList(claims['custom:sites']),
  );
}

export function requirePermission(user: AuthUser, p: Permission): void {
  if (!user.permissions.includes(p)) throw forbidden();
}

/** Data-scope rule from plan.md 1.1: Site HR may act only on their own sites. */
export function requireSite(user: AuthUser, siteCode: string): void {
  if (!user.allSites && !user.sites.includes(siteCode)) throw forbidden('This record belongs to a site you are not assigned to');
}

/** Filter for list queries: null = all sites. */
export const siteFilter = (user: AuthUser): string[] | null => (user.allSites ? null : user.sites);
