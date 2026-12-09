import { randomUUID } from 'node:crypto';
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { istDate } from '@hrms/shared';
import { ddb, T } from './db.ts';
import { key } from './table.ts';
import type { AuthUser } from './auth.ts';

export interface AuditEntry {
  action: string; // e.g. employee.approve
  entityType: string; // e.g. EMPLOYEE
  entityId: string;
  summary: string;
  changes?: Record<string, { from: unknown; to: unknown }>;
  meta?: Record<string, unknown>;
}

export interface AuditActor {
  sub: string;
  name: string;
  roles: string[];
  ip?: string;
}

export const actorOf = (u: AuthUser, ip?: string): AuditActor => ({ sub: u.sub, name: u.name, roles: u.roles, ip });
export const SYSTEM_ACTOR: AuditActor = { sub: 'system', name: 'System', roles: [] };

/** Builds the audit item; callers may put it inside their own transaction. */
export function auditItem(actor: AuditActor, e: AuditEntry, at = new Date()) {
  const ts = at.toISOString();
  const id = randomUUID();
  return {
    ...key.audit(istDate(at), ts, id),
    gsi1pk: `AUDITENT#${e.entityType}#${e.entityId}`,
    gsi1sk: ts,
    gsi2pk: `AUDITUSER#${actor.sub}`,
    gsi2sk: ts,
    type: 'AUDIT',
    id,
    at: ts,
    actor,
    ...e,
  };
}

export async function writeAudit(actor: AuditActor, e: AuditEntry): Promise<void> {
  await ddb.send(new PutCommand({ TableName: T.audit, Item: auditItem(actor, e) }));
}

/** Audit trail by IST date (default) or by entity, newest first. Reads the whole day / entity (capped) so it can be paged and counted. */
export async function listAudit(opts: { date?: string; entityType?: string; entityId?: string; max?: number }) {
  const max = opts.max ?? 5000;
  const byEntity = opts.entityType && opts.entityId;
  const items: Record<string, unknown>[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: T.audit,
        ...(byEntity
          ? {
              IndexName: 'GSI1',
              KeyConditionExpression: 'gsi1pk = :pk',
              ExpressionAttributeValues: { ':pk': `AUDITENT#${opts.entityType}#${opts.entityId}` },
            }
          : {
              KeyConditionExpression: 'pk = :pk',
              ExpressionAttributeValues: { ':pk': `AUDIT#${opts.date ?? istDate()}` },
            }),
        ScanIndexForward: false,
        ExclusiveStartKey: start,
      }),
    );
    for (const { pk, sk, gsi1pk, gsi1sk, gsi2pk, gsi2sk, ...rest } of res.Items ?? []) items.push(rest);
    start = res.LastEvaluatedKey;
  } while (start && items.length < max);
  return { items: items.slice(0, max), truncated: Boolean(start) || items.length > max };
}
