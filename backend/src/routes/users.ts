import { ROLE_LABELS, finalSites, formatPhone, validatePhone, validateUserInput, type HrmsUser, type UserInput } from '@hrms/shared';
import { matchesSearch } from '@hrms/shared';
import { pageOf } from '../lib/paging.ts';
import { actorOf, writeAudit } from '../lib/audit.ts';
import { directory, sameRoles, type UserPatch } from '../lib/directory.ts';
import { badRequest, created, forbidden, notFound, type ApiRequest, type Handler } from '../lib/http.ts';
import { revokeSessions } from '../lib/sessions.ts';
import { activeSiteCodes } from '../lib/masters.ts';

/** Login accounts = Cognito users. Super Admin only (route access user.manage). */

async function load(sub: string): Promise<HrmsUser> {
  const u = await directory().get(sub);
  if (!u) throw notFound('User');
  return u;
}

/** Site HR sites must be active sites from the Sites list (Phase 2). */
async function checkSites(sites: readonly string[]): Promise<string | undefined> {
  if (!sites.length) return undefined;
  const active = await activeSiteCodes();
  const missing = sites.filter((s) => !active.has(s));
  return missing.length ? `Not in the Sites list (or switched off): ${missing.join(', ')}` : undefined;
}

function fieldErrors(errors: Record<string, string | undefined>) {
  const e = Object.fromEntries(Object.entries(errors).filter(([, v]) => v));
  if (Object.keys(e).length) throw badRequest(Object.values(e).join('. '), { fields: e });
}

const audit = (req: ApiRequest, action: string, u: HrmsUser, summary: string, extra: Partial<Parameters<typeof writeAudit>[1]> = {}) =>
  writeAudit(actorOf(req.user, req.sourceIp), { action, entityType: 'USER', entityId: u.sub, summary, ...extra });

/** One page of logins; ?q= name / email / site, ?role= one role. */
export const list: Handler = async ({ query }) => {
  const users = await directory().list();
  users.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
  const rows = users.filter((u) => (!query.role || u.roles.includes(query.role as HrmsUser['roles'][number])) && matchesSearch(query.q, u.name, u.email, u.phone, u.sites.join(' ')));
  return { ...pageOf(rows, query), all: users.length };
};

export const get: Handler = async ({ params }) => load(params.sub);

export const create: Handler = async (req) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const { value, errors } = validateUserInput(body);
  const sites = value.roles ? finalSites(value.roles, value.sites ?? []) : { sites: [] };
  fieldErrors({ ...errors, sites: errors.sites ?? sites.error ?? (await checkSites(sites.sites)) });

  const input: UserInput = { ...(value as UserInput), sites: sites.sites };
  const u = await directory().create(input);
  await audit(req, 'user.create', u, `Created login for ${u.name} (${u.roles.map((r) => ROLE_LABELS[r]).join(', ')})`, {
    meta: { email: u.email, phone: u.phone, roles: u.roles, sites: u.sites },
  });
  return created(u);
};

export const update: Handler = async (req) => {
  const before = await load(req.params.sub);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const { value, errors } = validateUserInput(body, { partial: true });
  const roles = value.roles ?? before.roles;
  const sites = finalSites(roles, value.sites ?? before.sites);
  // only check sites that are being newly assigned, so an old closed site doesn't block other edits
  const added = sites.sites.filter((s) => !before.sites.includes(s));
  fieldErrors({ ...errors, sites: errors.sites ?? sites.error ?? (await checkSites(added)) });

  // Guard against locking everyone out
  if (req.user.sub === before.sub && before.roles.includes('SUPER_ADMIN') && !roles.includes('SUPER_ADMIN')) {
    throw forbidden('You cannot remove your own Super Admin role. Ask another Super Admin.');
  }

  const patch: UserPatch = {};
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  // Super Admin only (route access user.manage). Records point to the sub, so history stays with the person.
  if (value.email !== undefined && value.email !== before.email) {
    patch.email = value.email;
    changes.email = { from: before.email, to: value.email };
  }
  if (value.name !== undefined && value.name !== before.name) {
    patch.name = value.name;
    changes.name = { from: before.name, to: value.name };
  }
  if (value.phone !== undefined && value.phone !== before.phone) {
    patch.phone = value.phone;
    changes.phone = { from: before.phone, to: value.phone };
  }
  if (!sameRoles(roles, before.roles)) {
    patch.roles = roles;
    changes.roles = { from: before.roles, to: roles };
  }
  if (sites.sites.join(',') !== before.sites.join(',')) {
    patch.sites = sites.sites;
    changes.sites = { from: before.sites, to: sites.sites };
  }
  if (!Object.keys(patch).length) return before;

  const after = await directory().update(before.sub, patch);
  // New role, sites or sign-in email must not wait for the old token to expire
  const accessChanged = Boolean(patch.roles || patch.sites || patch.email);
  if (accessChanged) await revokeSessions(before.sub);
  const what = patch.email ? ` – sign-in email changed from ${before.email} to ${after.email}` : '';
  await audit(req, 'user.update', after, `Updated login for ${after.name}${what}${accessChanged ? ' (signed out)' : ''}`, { changes });
  return after;
};

export const disable: Handler = async (req) => {
  const u = await load(req.params.sub);
  if (u.sub === req.user.sub) throw forbidden('You cannot disable your own login');
  if (!u.enabled) return u;
  await directory().setEnabled(u.sub, false);
  await revokeSessions(u.sub);
  await audit(req, 'user.disable', u, `Disabled login for ${u.name}`);
  return { ...u, enabled: false };
};

export const enable: Handler = async (req) => {
  const u = await load(req.params.sub);
  if (u.enabled) return u;
  await directory().setEnabled(u.sub, true);
  await audit(req, 'user.enable', u, `Enabled login for ${u.name}`);
  return { ...u, enabled: true };
};

export const resetPassword: Handler = async (req) => {
  const u = await load(req.params.sub);
  if (!u.enabled) throw badRequest('Enable the login before resetting its password');
  const outcome = await directory().resetPassword(u.sub);
  if (outcome === 'reset_code_sent') await revokeSessions(u.sub);
  await audit(req, 'user.reset_password', u, outcome === 'invite_resent' ? `Re-sent invitation to ${u.name}` : `Reset password for ${u.name}`);
  return { outcome };
};

/** My account – every signed-in user (any role) reads their own login. */
export const myAccount: Handler = async (req) => load(req.user.sub);

/** My account – only the mobile number can be changed here; name, roles and sites stay with the Super Admin. */
export const updateMyAccount: Handler = async (req) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const extra = Object.keys(body).filter((k) => k !== 'phone');
  if (extra.length) throw badRequest(`Only the mobile number can be changed here (not ${extra.join(', ')})`);
  const p = validatePhone(body.phone);
  fieldErrors({ phone: p.error });
  const before = await load(req.user.sub);
  if (before.phone === p.phone) return before;
  const after = await directory().update(before.sub, { phone: p.phone });
  await audit(req, 'user.update', after, `${after.name} changed their mobile number to ${formatPhone(after.phone)}`, {
    changes: { phone: { from: before.phone, to: after.phone } },
  });
  return after;
};
