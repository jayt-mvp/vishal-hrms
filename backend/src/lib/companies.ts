import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { BUILT_IN_COMPANIES, DEFAULT_SERIAL, formatUin, nextUin, parseUin, type Company, type CompanyView, type SerialState } from '@hrms/shared';
import { ddb, T } from './db.ts';
import { key } from './table.ts';

/**
 * Group companies (09 Dec 2026). Each is one registry item (pk COMPANY, sk <code>) that also holds
 * the company's employee-number counter, so HO approval moves exactly one company's series.
 */

const strip = ({ pk, sk, type, entity, ...rest }: Record<string, unknown>) => rest as unknown as Company;

export const companyView = (c: Company): CompanyView => ({ ...c, next: nextUin(c), formatLocked: c.issuedCount > 0 });

async function query(): Promise<Company[]> {
  const out: Company[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new QueryCommand({ TableName: T.registry, KeyConditionExpression: 'pk = :p', ExpressionAttributeValues: { ':p': 'COMPANY' }, ConsistentRead: true, ExclusiveStartKey: start }),
    );
    out.push(...(r.Items ?? []).map(strip));
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

/**
 * The first read writes VE and VEPL. VE carries on the old group-wide counter (same prefix, digits
 * and last number), so numbers already issued to anyone stay as they are; VEPL starts its own series
 * with a placeholder prefix that Super Admin can change until its first number is issued.
 */
async function seed(): Promise<void> {
  const old = await ddb.send(new GetCommand({ TableName: T.registry, Key: key.serial(), ConsistentRead: true }));
  const legacy: SerialState = old.Item ? (({ pk, sk, type, entity, ...rest }) => rest as unknown as SerialState)(old.Item) : { ...DEFAULT_SERIAL };
  const now = new Date().toISOString();
  const rows: Company[] = BUILT_IN_COMPANIES.map((c, i) => ({
    code: c.code,
    name: c.name,
    active: true,
    ...(i === 0
      ? { prefix: legacy.prefix, digits: legacy.digits, last: legacy.last, issuedCount: legacy.issuedCount }
      : { prefix: legacy.prefix === 'VEPL' ? 'VP' : 'VEPL', digits: legacy.digits, last: 0, issuedCount: 0 }),
    version: 1,
    createdAt: now,
    updatedAt: now,
    updatedBy: 'System',
  }));
  for (const c of rows) {
    try {
      await ddb.send(new PutCommand({ TableName: T.registry, Item: { ...key.company(c.code), entity: 'COMPANY', ...c }, ConditionExpression: 'attribute_not_exists(pk)' }));
    } catch (e) {
      if ((e as Error).name !== 'ConditionalCheckFailedException') throw e; // written by a parallel first read
    }
  }
}

/** Every company, the built-in ones first, then in the order they were added. */
export async function listCompanies(): Promise<Company[]> {
  let rows = await query();
  if (!rows.length) {
    await seed();
    rows = await query();
  }
  const order = (c: Company) => BUILT_IN_COMPANIES.findIndex((b) => b.code === c.code);
  return rows.sort((a, b) => {
    const [oa, ob] = [order(a), order(b)];
    if (oa >= 0 || ob >= 0) return (oa < 0 ? 99 : oa) - (ob < 0 ? 99 : ob);
    return a.createdAt.localeCompare(b.createdAt) || a.code.localeCompare(b.code);
  });
}

export async function getCompany(code: string): Promise<Company | null> {
  if (!code) return null;
  return (await listCompanies()).find((c) => c.code === code.toUpperCase()) ?? null;
}

/** The registry item for a company, ready for a Put inside a transaction. */
export const companyItem = (c: Company) => ({ ...key.company(c.code), entity: 'COMPANY', ...c });

/**
 * An employee number as typed ("gp4512", "VP000003") in its proper form, with the company whose
 * series it belongs to; null when it matches no company's prefix and digits.
 */
export async function uinOf(typed: string): Promise<{ uin: string; company: Company } | null> {
  for (const c of await listCompanies()) {
    const n = parseUin(typed.trim().toUpperCase(), c);
    if (n !== null && n > 0) return { uin: formatUin(n, c), company: c };
  }
  return null;
}
