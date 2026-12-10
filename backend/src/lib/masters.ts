import { DeleteCommand, GetCommand, PutCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { MASTER_ID_FIELD, siteCompanies, type MasterKind, type MasterTypes, type Site } from '@hrms/shared';
import { ddb, T } from './db.ts';
import { key } from './table.ts';

/**
 * Storage for the master lists (plan.md 3.2). Sites and biometric devices have their own tables,
 * one row per site code / serial number. Contractors, designations and holidays share the
 * masters table (pk MASTER#<KIND>, sk <id>). Every list is small enough to read whole.
 */

type Store = { table: string; key: (id: string) => Record<string, string>; idAttr: string; list: (start?: Record<string, unknown>) => ScanCommand | QueryCommand };

function store(kind: MasterKind): Store {
  if (kind === 'sites' || kind === 'devices') {
    const table = kind === 'sites' ? T.sites : T.devices;
    const idAttr = MASTER_ID_FIELD[kind];
    return { table, idAttr, key: (id) => ({ [idAttr]: id }), list: (start) => new ScanCommand({ TableName: table, ExclusiveStartKey: start }) };
  }
  return {
    table: T.masters,
    idAttr: 'pk',
    key: (id) => key.master(kind, id),
    list: (start) => new QueryCommand({ TableName: T.masters, KeyConditionExpression: 'pk = :p', ExpressionAttributeValues: { ':p': key.master(kind, '').pk }, ExclusiveStartKey: start }),
  };
}

// masters have their own 'type' field (site type, holiday type), so the shared table's keys are dropped by name
const strip = <T>({ pk, sk, entity, ...rest }: Record<string, unknown>) => rest as T;

/** Sites saved before 10 Dec 2026 have one `company`: read them with it as their only company. */
function read<K extends MasterKind>(kind: K, item: Record<string, unknown>): MasterTypes[K] {
  const row = strip<MasterTypes[K]>(item);
  if (kind === 'sites') {
    const s = row as unknown as Site;
    if (!s.companies?.length) return { ...s, companies: siteCompanies(s) } as unknown as MasterTypes[K];
  }
  return row;
}

export async function listMaster<K extends MasterKind>(kind: K): Promise<MasterTypes[K][]> {
  const s = store(kind);
  const out: MasterTypes[K][] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(s.list(start));
    out.push(...(r.Items ?? []).map((i) => read(kind, i)));
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

export async function getMaster<K extends MasterKind>(kind: K, id: string): Promise<MasterTypes[K] | null> {
  if (!id || id.length > 64) return null;
  const s = store(kind);
  const r = await ddb.send(new GetCommand({ TableName: s.table, Key: s.key(id) }));
  return r.Item ? read(kind, r.Item) : null;
}

export const masterId = <K extends MasterKind>(kind: K, item: MasterTypes[K]) => String((item as unknown as Record<string, unknown>)[MASTER_ID_FIELD[kind]]);

const itemOf = <K extends MasterKind>(kind: K, item: MasterTypes[K]) => ({ ...item, ...store(kind).key(masterId(kind, item)) });

/** Insert only if the id is free; returns false if it was taken. */
export async function insertMaster<K extends MasterKind>(kind: K, item: MasterTypes[K]): Promise<boolean> {
  const s = store(kind);
  try {
    await ddb.send(new PutCommand({ TableName: s.table, Item: itemOf(kind, item), ConditionExpression: 'attribute_not_exists(#id)', ExpressionAttributeNames: { '#id': s.idAttr } }));
    return true;
  } catch (e) {
    if ((e as Error).name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

/** Replace an existing record, failing if someone else saved it in between (updatedAt check). */
export async function replaceMaster<K extends MasterKind>(kind: K, item: MasterTypes[K], expectedUpdatedAt: string): Promise<boolean> {
  const s = store(kind);
  try {
    await ddb.send(
      new PutCommand({
        TableName: s.table,
        Item: itemOf(kind, item),
        ConditionExpression: 'attribute_exists(#id) AND updatedAt = :u',
        ExpressionAttributeNames: { '#id': s.idAttr },
        ExpressionAttributeValues: { ':u': expectedUpdatedAt },
      }),
    );
    return true;
  } catch (e) {
    if ((e as Error).name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

export async function deleteMaster(kind: MasterKind, id: string): Promise<void> {
  const s = store(kind);
  await ddb.send(new DeleteCommand({ TableName: s.table, Key: s.key(id) }));
}

/** Site codes that exist and are active – used to check users, devices and holidays. */
export async function activeSiteCodes(): Promise<Set<string>> {
  return new Set((await listMaster('sites')).filter((s) => s.active).map((s) => s.code));
}
