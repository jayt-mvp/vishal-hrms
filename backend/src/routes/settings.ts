import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  DEFAULT_ATTENDANCE_RULES,
  DEFAULT_STATUTORY,
  istDate,
  ratesOn,
  validateAttendanceRules,
  validateStatutory,
  type AttendanceRules,
  type StatutoryRates,
} from '@hrms/shared';
import { actorOf, writeAudit } from '../lib/audit.ts';
import { ddb, T } from '../lib/db.ts';
import { badRequest, conflict, created, notFound, type Handler } from '../lib/http.ts';
import { key } from '../lib/table.ts';

const strip = <T>({ pk, sk, type, entity, ...rest }: Record<string, unknown>) => rest as T;

function fail(errors: Record<string, string>) {
  const e = Object.fromEntries(Object.entries(errors).filter(([, v]) => v));
  if (Object.keys(e).length) throw badRequest(Object.values(e).join('. '), { fields: e });
}

// ---------------- Attendance rules ----------------

export const getAttendanceRules: Handler = async () => {
  const r = await ddb.send(new GetCommand({ TableName: T.settings, Key: key.attendanceRules() }));
  // rules saved before newer fields existed lack them – fill them from the defaults.
  // Dropped on 02 Dec 2026: halfDayPercent (now hour limits) and singlePunch (always Pending – Single Punch).
  type Old = AttendanceRules & { halfDayPercent?: number; singlePunch?: string };
  const { halfDayPercent: _pct, singlePunch: _sp, ...saved } = (r.Item ? strip<Old>(r.Item) : {}) as Old;
  return { ...DEFAULT_ATTENDANCE_RULES, ...saved };
};

export const putAttendanceRules: Handler = async (req) => {
  const before = (await getAttendanceRules(req)) as AttendanceRules;
  const { value, errors } = validateAttendanceRules((req.body ?? {}) as Record<string, unknown>);
  fail(errors);
  const after: AttendanceRules = { ...value, updatedAt: new Date().toISOString(), updatedBy: req.user.name };
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(value)) if ((before as unknown as Record<string, unknown>)[k] !== v) changes[k] = { from: (before as unknown as Record<string, unknown>)[k], to: v };
  if (!Object.keys(changes).length) return before;
  await ddb.send(new PutCommand({ TableName: T.settings, Item: { ...key.attendanceRules(), type: 'SETTINGS', ...after } }));
  await writeAudit(actorOf(req.user, req.sourceIp), { action: 'settings.attendance', entityType: 'SETTINGS', entityId: 'ATTENDANCE', summary: 'Updated attendance rules', changes });
  return after;
};

// ---------------- Statutory rates (effective-dated) ----------------

async function listStatutory(): Promise<StatutoryRates[]> {
  const r = await ddb.send(
    new QueryCommand({
      TableName: T.settings,
      KeyConditionExpression: 'pk = :p AND begins_with(sk, :s)',
      ExpressionAttributeValues: { ':p': 'SETTINGS', ':s': 'STATUTORY#' },
      ScanIndexForward: false,
    }),
  );
  return (r.Items ?? []).map((i) => strip<StatutoryRates>(i));
}

export const getStatutory: Handler = async () => {
  const versions = await listStatutory();
  const today = istDate();
  const current = ratesOn(versions, today);
  return { today, current, versions, defaults: DEFAULT_STATUTORY };
};

/**
 * New version. History is never rewritten: a version can be added only after the one already in
 * force today; a future version can be replaced or deleted until its date arrives.
 */
export const createStatutory: Handler = async (req) => {
  const { value, errors } = validateStatutory((req.body ?? {}) as Record<string, unknown>);
  fail(errors);
  const today = istDate();
  const versions = await listStatutory();
  const inForce = ratesOn(versions, today);
  const same = versions.find((v) => v.effectiveFrom === value.effectiveFrom);
  if (same && same.effectiveFrom <= today) {
    throw conflict('Rates already in force cannot be changed. Add a new version from a later date.', { fields: { effectiveFrom: 'Already in force' } });
  }
  if (inForce && value.effectiveFrom <= inForce.effectiveFrom) {
    throw badRequest(`New rates must apply after ${inForce.effectiveFrom}, the date of the rates in force today.`, {
      fields: { effectiveFrom: `Must be after ${inForce.effectiveFrom}` },
    });
  }
  const item: StatutoryRates = { ...value, createdAt: new Date().toISOString(), createdBy: req.user.name };
  await ddb.send(new PutCommand({ TableName: T.settings, Item: { ...key.statutory(item.effectiveFrom), type: 'SETTINGS', ...item } }));
  await writeAudit(actorOf(req.user, req.sourceIp), {
    action: 'settings.statutory',
    entityType: 'SETTINGS',
    entityId: `STATUTORY#${item.effectiveFrom}`,
    summary: `${same ? 'Replaced' : 'Added'} statutory rates effective ${item.effectiveFrom}`,
    meta: { note: item.note },
  });
  return created(item);
};

export const deleteStatutory: Handler = async (req) => {
  const id = req.params.id;
  const versions = await listStatutory();
  const v = versions.find((x) => x.effectiveFrom === id);
  if (!v) throw notFound('Rate version');
  if (v.effectiveFrom <= istDate()) throw conflict('Rates already in force cannot be deleted');
  await ddb.send(new DeleteCommand({ TableName: T.settings, Key: key.statutory(id) }));
  await writeAudit(actorOf(req.user, req.sourceIp), {
    action: 'settings.statutory.delete',
    entityType: 'SETTINGS',
    entityId: `STATUTORY#${id}`,
    summary: `Deleted future statutory rates effective ${id}`,
  });
  return { deleted: true };
};
