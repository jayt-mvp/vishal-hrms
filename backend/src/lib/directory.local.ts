import { randomUUID } from 'node:crypto';
import { GetCommand, PutCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { HrmsUser, UserInput } from '@hrms/shared';
import { ddb, T } from './db.ts';
import { conflict, notFound } from './http.ts';
import { key } from './table.ts';
import type { ResetOutcome, UserDirectory, UserPatch } from './directory.ts';

const strip = ({ pk, sk, gsi1pk, gsi1sk, type, ...u }: Record<string, unknown>) => ({ emailVerified: true, phone: '', ...u }) as unknown as HrmsUser;
const item = (u: HrmsUser) => ({ ...key.devUser(u.sub), gsi1pk: 'DEVUSERS', gsi1sk: u.email, type: 'DEVUSER', ...u });

/**
 * AUTH_MODE=dev only. Same behaviour as the Cognito directory, stored in the local
 * table, without passwords or email. Never used in Lambda (config forces cognito).
 */
export class LocalDirectory implements UserDirectory {
  async list(): Promise<HrmsUser[]> {
    const out: HrmsUser[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const r = await ddb.send(
        new QueryCommand({ TableName: T.users, IndexName: 'GSI1', KeyConditionExpression: 'gsi1pk = :p', ExpressionAttributeValues: { ':p': 'DEVUSERS' }, ExclusiveStartKey: start }),
      );
      out.push(...(r.Items ?? []).map(strip));
      start = r.LastEvaluatedKey;
    } while (start);
    return out;
  }

  async get(sub: string): Promise<HrmsUser | null> {
    if (!sub || sub.length > 128) return null;
    const r = await ddb.send(new GetCommand({ TableName: T.users, Key: key.devUser(sub) }));
    return r.Item ? strip(r.Item) : null;
  }

  /** `seeded` logins count as already signed in (Active); new ones start as Invited, like Cognito. */
  async create(input: UserInput, sub: string = randomUUID(), seeded = false): Promise<HrmsUser> {
    const now = new Date().toISOString();
    const status = seeded ? 'CONFIRMED' : 'FORCE_CHANGE_PASSWORD';
    const u: HrmsUser = { sub, ...input, enabled: true, emailVerified: true, status, createdAt: now, updatedAt: now };
    try {
      await ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            // email guard = Cognito's unique email alias
            { Put: { TableName: T.users, Item: { ...key.devEmail(u.email), sub }, ConditionExpression: 'attribute_not_exists(pk)' } },
            { Put: { TableName: T.users, Item: item(u), ConditionExpression: 'attribute_not_exists(pk)' } },
          ],
        }),
      );
    } catch (e) {
      if ((e as Error).name === 'TransactionCanceledException') throw conflict('A login with this email already exists');
      throw e;
    }
    console.log(`[dev-directory] created ${u.email} (${u.roles.join(', ')}) – in AWS Cognito would email a temporary password`);
    return u;
  }

  private async save(sub: string, change: (u: HrmsUser) => Partial<HrmsUser>): Promise<HrmsUser> {
    const u = await this.get(sub);
    if (!u) throw notFound('User');
    const next = { ...u, ...change(u), updatedAt: new Date().toISOString() };
    await ddb.send(new PutCommand({ TableName: T.users, Item: item(next) }));
    return next;
  }

  async update(sub: string, patch: UserPatch): Promise<HrmsUser> {
    const u = await this.get(sub);
    if (!u) throw notFound('User');
    const change = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<HrmsUser>;
    if (!change.email || change.email === u.email) return this.save(sub, () => ({ ...change, email: u.email }));
    // Move the unique-email guard with the login, like Cognito's email alias
    const next = { ...u, ...change, updatedAt: new Date().toISOString() };
    try {
      await ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: T.users, Item: { ...key.devEmail(next.email), sub }, ConditionExpression: 'attribute_not_exists(pk)' } },
            { Delete: { TableName: T.users, Key: key.devEmail(u.email) } },
            { Put: { TableName: T.users, Item: item(next) } },
          ],
        }),
      );
    } catch (e) {
      if ((e as Error).name === 'TransactionCanceledException') throw conflict('A login with this email already exists');
      throw e;
    }
    return next;
  }

  async setEnabled(sub: string, enabled: boolean): Promise<void> {
    await this.save(sub, () => ({ enabled }));
  }

  async resetPassword(sub: string): Promise<ResetOutcome> {
    const u = await this.get(sub);
    if (!u) throw notFound('User');
    const outcome = u.status === 'FORCE_CHANGE_PASSWORD' ? 'invite_resent' : 'reset_code_sent';
    console.log(`[dev-directory] ${outcome} for ${u.email} – no email is sent locally`);
    return outcome;
  }

  async signOutEverywhere(): Promise<void> {
    // dev sign-in has no tokens; every request re-reads the user, so changes apply at once
  }
}
