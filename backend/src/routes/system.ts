import type { Handler } from '../lib/http.ts';
import { listAudit } from '../lib/audit.ts';
import { badRequest } from '../lib/http.ts';
import { matchesSearch } from '@hrms/shared';
import { pageOf } from '../lib/paging.ts';

export const health: Handler = async () => ({ ok: true, service: 've-hrms-api', time: new Date().toISOString() });

/** Who am I + what can I do. The React app builds its menu from `permissions`. */
export const me: Handler = async ({ user }) => ({
  sub: user.sub,
  email: user.email,
  name: user.name,
  roles: user.roles,
  permissions: user.permissions,
  sites: user.sites,
  allSites: user.allSites,
});

/** One page of the audit trail for a date (or one record), newest first. ?q= action / summary / person / record. */
export const auditList: Handler = async ({ query }) => {
  if (query.date && !/^\d{4}-\d{2}-\d{2}$/.test(query.date)) throw badRequest('date must be YYYY-MM-DD');
  const { items, truncated } = await listAudit({ date: query.date, entityType: query.entityType, entityId: query.entityId });
  const rows = items.filter((r) => {
    const a = r as { action?: string; summary?: string; entityType?: string; entityId?: string; actor?: { name?: string } };
    return matchesSearch(query.q, a.action, a.summary, a.entityType, a.entityId, a.actor?.name);
  });
  return { ...pageOf(rows, query), truncated };
};
