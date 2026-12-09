import { randomUUID } from 'node:crypto';
import { GetCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { matchesSearch, paginate } from '@hrms/shared';
import { optionalPaging } from '../lib/paging.ts';
import {
  DEFAULT_BREAK_MINUTES,
  istDate,
  validateShift,
  validateShiftVersion,
  validateSite,
  versionOn,
  WEEKDAYS,
  type Shift,
  type ShiftVersion,
  type Site,
  type TimingImportRow,
  type Weekday,
} from '@hrms/shared';
import { actorOf, writeAudit } from '../lib/audit.ts';
import { ddb, T } from '../lib/db.ts';
import { badRequest, conflict, created, notFound, type ApiRequest, type Handler } from '../lib/http.ts';
import { getMaster, insertMaster } from '../lib/masters.ts';
import { key } from '../lib/table.ts';
import { listCompanies } from '../lib/companies.ts';

/** Shifts per site with dated timing revisions (plan.md 2.5a). Shifts table, one row per shift id. */

const strip = ({ entity, ...rest }: Record<string, unknown>) => rest as unknown as Shift;

export async function listShifts(siteCode?: string): Promise<Shift[]> {
  const out: Shift[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new ScanCommand({ TableName: T.shifts, ExclusiveStartKey: start }),
    );
    out.push(...(r.Items ?? []).map(strip));
    start = r.LastEvaluatedKey;
  } while (start);
  return siteCode ? out.filter((s) => s.siteCode === siteCode) : out;
}

export async function getShift(id: string): Promise<Shift | null> {
  if (!/^[a-z0-9-]{4,40}$/.test(id)) return null;
  const r = await ddb.send(new GetCommand({ TableName: T.shifts, Key: key.shift(id) }));
  return r.Item ? strip(r.Item) : null;
}

async function save(s: Shift, before: Shift | null) {
  try {
    await ddb.send(
      new PutCommand({
        TableName: T.shifts,
        Item: { ...s, ...key.shift(s.id) },
        ConditionExpression: before ? 'updatedAt = :u' : 'attribute_not_exists(id)',
        ...(before ? { ExpressionAttributeValues: { ':u': before.updatedAt } } : {}),
      }),
    );
  } catch (e) {
    if ((e as Error).name === 'ConditionalCheckFailedException') throw conflict('Someone else changed this shift just now. Reload and try again.');
    throw e;
  }
}

function fail(errors: Record<string, string | undefined>) {
  const e = Object.fromEntries(Object.entries(errors).filter(([, v]) => v)) as Record<string, string>;
  if (Object.keys(e).length) throw badRequest(Object.values(e).join('. '), { fields: e });
}

const audit = (req: ApiRequest, action: string, s: Shift, summary: string, meta?: Record<string, unknown>) =>
  writeAudit(actorOf(req.user, req.sourceIp), { action: `shift.${action}`, entityType: 'SHIFT', entityId: s.id, summary, meta });

/**
 * Revisions are never rewritten once in force: a new one must start after the revision in force
 * today; a future revision with the same date replaces the planned one.
 */
function addVersion(s: Shift, v: ShiftVersion): Shift {
  const today = istDate();
  const inForce = versionOn(s, today);
  const same = s.versions.find((x) => x.effectiveFrom === v.effectiveFrom);
  if (same && same.effectiveFrom <= today) throw conflict(`Timings from ${v.effectiveFrom} are already in force. Add a revision from a later date.`, { fields: { effectiveFrom: 'Already in force' } });
  if (inForce && v.effectiveFrom < inForce.effectiveFrom) {
    throw badRequest(`New timings must start after ${inForce.effectiveFrom}, the revision in force today.`, { fields: { effectiveFrom: `After ${inForce.effectiveFrom}` } });
  }
  const versions = [...s.versions.filter((x) => x.effectiveFrom !== v.effectiveFrom), v].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  return { ...s, versions };
}

async function checkNameFree(siteCode: string, name: string, selfId: string | null) {
  const clash = (await listShifts(siteCode)).find((x) => x.id !== selfId && x.name.toLowerCase() === name.toLowerCase());
  if (clash) throw badRequest(`${siteCode} already has a shift called ${clash.name}`, { fields: { name: 'Already used at this site' } });
}

// ---------------- handlers ----------------

/** Without page / pageSize: every shift (dropdowns, timing export). With them: one page, ?q= site / shift / tag. */
export const list: Handler = async ({ query }) => {
  const rows = await listShifts(query.site);
  rows.sort((a, b) => a.siteCode.localeCompare(b.siteCode) || a.name.localeCompare(b.name));
  const paging = optionalPaging(query);
  if (!paging) return { items: rows, today: istDate() };
  const matching = rows.filter((s) => matchesSearch(query.q, s.siteCode, s.name, s.tags.join(' ')));
  return { ...paginate(matching, paging), activeCount: rows.filter((s) => s.active).length, today: istDate() };
};

export const create: Handler = async (req) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const { value, errors } = validateShift(body);
  const ver = validateShiftVersion(body.version);
  fail({ ...errors, ...Object.fromEntries(Object.entries(ver.errors).map(([k, v]) => [`version.${k}`, v])) });
  const site = await getMaster('sites', value.siteCode!);
  if (!site || !site.active) fail({ siteCode: 'Choose an active site' });
  await checkNameFree(value.siteCode!, value.name!, null);
  const now = new Date().toISOString();
  const s: Shift = { id: randomUUID().slice(0, 8), siteCode: value.siteCode!, name: value.name!, tags: value.tags ?? [], versions: [ver.value!], active: true, createdAt: now, updatedAt: now };
  await save(s, null);
  await audit(req, 'create', s, `Added shift ${s.name} at ${s.siteCode}`);
  return created(s);
};

export const update: Handler = async (req) => {
  const before = await getShift(req.params.id);
  if (!before) throw notFound('Shift');
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (body.siteCode !== undefined && String(body.siteCode).toUpperCase() !== before.siteCode) throw badRequest('A shift cannot move to another site – add a new shift there');
  const { value, errors } = validateShift({ name: body.name, tags: body.tags, active: body.active }, true);
  fail(errors);
  if (value.name) await checkNameFree(before.siteCode, value.name, before.id);
  const after: Shift = { ...before, ...value, siteCode: before.siteCode, updatedAt: new Date().toISOString() };
  await save(after, before);
  await audit(req, 'update', after, `Updated shift ${after.name} at ${after.siteCode}${value.active === false ? ' (switched off)' : ''}`);
  return after;
};

export const createVersion: Handler = async (req) => {
  const before = await getShift(req.params.id);
  if (!before) throw notFound('Shift');
  const ver = validateShiftVersion(req.body);
  fail(ver.errors);
  const after = { ...addVersion(before, ver.value!), updatedAt: new Date().toISOString() };
  await save(after, before);
  await audit(req, 'timings', after, `New timings for ${after.name} at ${after.siteCode} from ${ver.value!.effectiveFrom}`);
  return after;
};

/**
 * Edit one revision (02 Dec 2026):
 * - upcoming: anything, including the start date (still after the revision in force today);
 * - in force today: a correction of days, hours, break and note – the start date stays;
 * - older revisions already replaced by a later one: read-only, so history is kept.
 */
export const updateVersion: Handler = async (req) => {
  const before = await getShift(req.params.id);
  if (!before) throw notFound('Shift');
  const date = req.params.date;
  const old = before.versions.find((v) => v.effectiveFrom === date);
  if (!old) throw notFound('Timing revision');
  const today = istDate();
  const inForce = versionOn(before, today);
  const isUpcoming = date > today;
  if (!isUpcoming && old !== inForce) throw conflict('Older timings already replaced by later ones cannot be edited');
  const ver = validateShiftVersion(req.body);
  fail(ver.errors);
  const v = ver.value!;
  if (!isUpcoming && v.effectiveFrom !== date) throw badRequest('Timings in force keep their start date. To change timings from a new date, add new timings.', { fields: { effectiveFrom: 'Cannot change – already in force' } });
  if (isUpcoming) {
    if (v.effectiveFrom <= today) throw badRequest('Upcoming timings must start after today', { fields: { effectiveFrom: 'After today' } });
    if (inForce && v.effectiveFrom <= inForce.effectiveFrom) throw badRequest(`Must start after ${inForce.effectiveFrom}, the revision in force today`, { fields: { effectiveFrom: `After ${inForce.effectiveFrom}` } });
    if (v.effectiveFrom !== date && before.versions.some((x) => x.effectiveFrom === v.effectiveFrom)) throw conflict(`There are already timings from ${v.effectiveFrom}`, { fields: { effectiveFrom: 'Already used' } });
  }
  if (JSON.stringify(v) === JSON.stringify(validateShiftVersion(old).value)) throw badRequest('Nothing changed');
  const versions = [...before.versions.filter((x) => x.effectiveFrom !== date), v].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const after = { ...before, versions, updatedAt: new Date().toISOString() };
  await save(after, before);
  await writeAudit(actorOf(req.user, req.sourceIp), {
    action: 'shift.timings.edit',
    entityType: 'SHIFT',
    entityId: after.id,
    summary: `${isUpcoming ? 'Edited upcoming' : 'Corrected in-force'} timings for ${after.name} at ${after.siteCode} from ${date}${v.effectiveFrom !== date ? ` (now from ${v.effectiveFrom})` : ''}`,
    changes: { timings: { from: old, to: v } },
  });
  return after;
};

export const deleteVersion: Handler = async (req) => {
  const before = await getShift(req.params.id);
  if (!before) throw notFound('Shift');
  const date = req.params.date;
  if (!before.versions.some((v) => v.effectiveFrom === date)) throw notFound('Timing revision');
  if (date <= istDate()) throw conflict('Timings already in force cannot be deleted');
  if (before.versions.length === 1) throw conflict('A shift needs at least one timing revision');
  const after = { ...before, versions: before.versions.filter((v) => v.effectiveFrom !== date), updatedAt: new Date().toISOString() };
  await save(after, before);
  await audit(req, 'timings.delete', after, `Deleted planned timings for ${after.name} from ${date}`);
  return after;
};

// ---------------- import (fixed Excel template, shared/shiftImport.ts) ----------------

/**
 * One call for the whole template. Rows with the same site + shift + effective date form one
 * revision (different days may have different hours). Every row is checked before anything is
 * written. New sites are created (name and company required); existing shifts get new revisions.
 */
export const importTimings: Handler = async (req) => {
  const b = (req.body ?? {}) as { rows?: Partial<TimingImportRow>[] };
  const rows = Array.isArray(b.rows) ? b.rows.slice(0, 1000) : [];
  if (!rows.length) throw badRequest('No rows to import');
  const problems: string[] = [];
  const at = (r: Partial<TimingImportRow>, i: number) => `Row ${r.line ?? i + 2} (${r.siteCode ?? '?'} ${r.shiftName ?? ''})`;

  // ---- sites: existing, or new from the first row that names it ----
  const codes = [...new Set(rows.map((r) => String(r.siteCode ?? '').trim().toUpperCase()))];
  const existing = new Map<string, Site>();
  for (const c of codes) {
    const s = await getMaster('sites', c);
    if (s) existing.set(c, s);
  }
  const newSites = new Map<string, Partial<Site>>();
  const companies = new Set((await listCompanies()).filter((c) => c.active).map((c) => c.code));
  rows.forEach((r, i) => {
    const code = String(r.siteCode ?? '').trim().toUpperCase();
    if (existing.has(code) || newSites.has(code)) return;
    const named = rows.find((x) => String(x.siteCode ?? '').trim().toUpperCase() === code && (x.siteName || x.company)) ?? r;
    const v = validateSite({ code, name: named.siteName, company: named.company, type: named.siteType || 'SITE', state: named.state || 'Gujarat', city: '', address: '' });
    if (Object.keys(v.errors).length) problems.push(`${at(r, i)}: ${code} is a new site – give its Site Name and Company (${Object.values(v.errors).join(', ')})`);
    else if (!companies.has(String(v.value.company))) problems.push(`${at(r, i)}: ${code} – company ${v.value.company} is not on the Companies list (or is switched off)`);
    else newSites.set(code, v.value);
  });

  // ---- revisions: group by site + shift + effective date ----
  interface Group { siteCode: string; name: string; tags: Set<string>; effectiveFrom: string; breakMinutes: number; days: Partial<Record<Weekday, { in: string; out: string }>>; first: string }
  const groups = new Map<string, Group>();
  rows.forEach((r, i) => {
    const sh = validateShift({ siteCode: r.siteCode, name: r.shiftName, tags: r.tags ?? [] });
    if (Object.keys(sh.errors).length) return void problems.push(`${at(r, i)}: ${Object.values(sh.errors).join(', ')}`);
    const days = (r.days ?? []).filter((d) => (WEEKDAYS as readonly string[]).includes(d));
    if (!days.length) return void problems.push(`${at(r, i)}: no working days`);
    const k = `${sh.value.siteCode}|${sh.value.name!.toLowerCase()}|${r.effectiveFrom}`;
    const g = groups.get(k) ?? { siteCode: sh.value.siteCode!, name: sh.value.name!, tags: new Set<string>(), effectiveFrom: String(r.effectiveFrom ?? ''), breakMinutes: Number(r.breakMinutes ?? DEFAULT_BREAK_MINUTES), days: {}, first: at(r, i) };
    if (g.breakMinutes !== Number(r.breakMinutes ?? DEFAULT_BREAK_MINUTES)) problems.push(`${at(r, i)}: break differs from ${g.first} for the same shift and date`);
    for (const d of days) {
      if (g.days[d]) problems.push(`${at(r, i)}: ${d} is already given for this shift and date`);
      g.days[d] = { in: String(r.in ?? ''), out: String(r.out ?? '') };
    }
    sh.value.tags!.forEach((t) => g.tags.add(t));
    groups.set(k, g);
  });
  const plan: { group: Group; version: ShiftVersion }[] = [];
  for (const g of groups.values()) {
    const v = validateShiftVersion({ effectiveFrom: g.effectiveFrom, breakMinutes: g.breakMinutes, days: g.days, note: 'Imported from timing template' });
    if (v.value) plan.push({ group: g, version: v.value });
    else problems.push(`${g.first}: ${Object.values(v.errors).join(', ')}`);
  }

  // ---- revisions must be allowed on existing shifts (oldest first) ----
  const shifts = await listShifts();
  const work = new Map<string, Shift>(); // key site|name → shift as it will be after this import
  const shiftKey = (site: string, name: string) => `${site}|${name.toLowerCase()}`;
  for (const s of shifts) work.set(shiftKey(s.siteCode, s.name), s);
  const touched = new Map<string, { before: Shift | null; created: boolean; revisions: number }>();
  const now = new Date().toISOString();
  for (const { group: g, version } of plan.sort((a, b) => a.version.effectiveFrom.localeCompare(b.version.effectiveFrom))) {
    if (!existing.has(g.siteCode) && !newSites.has(g.siteCode)) continue; // already reported
    const k = shiftKey(g.siteCode, g.name);
    const cur = work.get(k);
    try {
      const next: Shift = cur
        ? { ...addVersion(cur, version), tags: [...new Set([...cur.tags, ...g.tags])] }
        : { id: randomUUID().slice(0, 8), siteCode: g.siteCode, name: g.name, tags: [...g.tags], versions: [version], active: true, createdAt: now, updatedAt: now };
      const t = touched.get(k) ?? { before: shifts.find((s) => shiftKey(s.siteCode, s.name) === k) ?? null, created: !cur, revisions: 0 };
      t.revisions++;
      touched.set(k, t);
      work.set(k, next);
    } catch (e) {
      problems.push(`${g.first}: ${(e as Error).message}`);
    }
  }
  if (problems.length) throw badRequest(`Nothing was imported – fix these first: ${problems.join(' | ')}`, { rows: problems });

  // ---- write ----
  const result = { sitesCreated: 0, shiftsCreated: 0, revisionsAdded: 0 };
  for (const site of newSites.values()) {
    const full = { ...site, active: true, createdAt: now, updatedAt: now } as Site;
    if (await insertMaster('sites', full)) {
      result.sitesCreated++;
      await writeAudit(actorOf(req.user, req.sourceIp), { action: 'master.create', entityType: 'SITES', entityId: full.code, summary: `Added site ${full.name} (timing import)` });
    }
  }
  for (const [k, t] of touched) {
    await save({ ...work.get(k)!, updatedAt: new Date().toISOString() }, t.before);
    if (t.created) {
      result.shiftsCreated++;
      result.revisionsAdded += t.revisions - 1;
    } else result.revisionsAdded += t.revisions;
  }
  await writeAudit(actorOf(req.user, req.sourceIp), {
    action: 'shift.import',
    entityType: 'SHIFT',
    entityId: 'IMPORT',
    summary: `Imported site timings: ${result.sitesCreated} sites, ${result.shiftsCreated} shifts, ${result.revisionsAdded} revisions`,
  });
  return result;
};
