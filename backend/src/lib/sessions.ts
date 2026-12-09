import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, T } from './db.ts';
import { directory } from './directory.ts';
import { key } from './table.ts';

/**
 * Cognito ID tokens stay valid for up to an hour after a role change or disable.
 * To make those changes apply at once, the API refuses tokens issued before the
 * user's `revokedAt`, and Cognito revokes the refresh token so no new one is issued.
 */
export async function revokeSessions(sub: string): Promise<void> {
  await ddb.send(new PutCommand({ TableName: T.users, Item: { ...key.session(sub), type: 'SESSION', revokedAt: Date.now() } }));
  await directory().signOutEverywhere(sub);
}

/** Epoch ms, or 0 when never revoked. */
export async function revokedAt(sub: string): Promise<number> {
  const r = await ddb.send(new GetCommand({ TableName: T.users, Key: key.session(sub), ProjectionExpression: 'revokedAt' }));
  return Number(r.Item?.revokedAt ?? 0);
}

/** Token `iat` from API Gateway claims ("Fri Nov 28 10:15:42 UTC 2026") or a raw JWT (seconds). Epoch seconds. */
export function issuedAtSeconds(v: unknown): number {
  if (typeof v === 'number') return v;
  const s = String(v ?? '');
  if (/^\d+$/.test(s)) return Number(s);
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}
