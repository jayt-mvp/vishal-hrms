import { randomUUID } from 'node:crypto';
import { MASTER_ID_FIELD, MASTER_LABELS, MASTER_SEARCH_TEXT, MASTER_VALIDATORS, matchesSearch, paginate, siteCompanies, type Designation, type Site, type MasterErrors, type MasterKind, type MasterTypes } from '@hrms/shared';
import { optionalPaging } from '../lib/paging.ts';
import { actorOf, writeAudit } from '../lib/audit.ts';
import { HttpError, badRequest, conflict, created, notFound, type ApiRequest, type Handler } from '../lib/http.ts';
import { getCompany } from '../lib/companies.ts';
import { activeSiteCodes, deleteMaster, getMaster, insertMaster, listMaster, masterId, replaceMaster } from '../lib/masters.ts';

/**
 * CRUD for the master lists (plan.md Phase 2). One set of handlers per kind:
 * GET (any signed-in user), POST / PUT (site.manage or master.manage), DELETE (holidays only).
 */

type Rec = Record<string, unknown>;
const lower = (v: unknown) => String(v ?? '').trim().toLowerCase();

function fail(errors: MasterErrors) {
  const e = Object.fromEntries(Object.entries(errors).filter(([, v]) => v));
  if (Object.keys(e).length) throw badRequest(Object.values(e).join('. '), { fields: e });
}

const SORT: { [K in MasterKind]: (a: MasterTypes[K], b: MasterTypes[K]) => number } = {
  sites: (a, b) => a.code.localeCompare(b.code),
  devices: (a, b) => a.serial.localeCompare(b.serial),
  contractors: (a, b) => a.name.localeCompare(b.name),
  designations: (a, b) => a.name.localeCompare(b.name),
  holidays: (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name),
};

/** Rules that need other records: duplicates and links to sites. */
async function checkRules<K extends MasterKind>(kind: K, item: MasterTypes[K], selfId: string | null): Promise<void> {
  const r = item as unknown as Rec;
  const others = (await listMaster(kind)).filter((x) => masterId(kind, x) !== selfId) as unknown as Rec[];
  const errors: MasterErrors = {};

  if (kind === 'contractors' || kind === 'designations') {
    if (others.some((o) => lower(o.name) === lower(r.name))) errors.name = `A ${MASTER_LABELS[kind].one.toLowerCase()} with this name already exists`;
  }
  if (kind === 'contractors' && r.gstin && others.some((o) => o.gstin === r.gstin)) errors.gstin = 'Another contractor has this GSTIN';
  if (kind === 'holidays' && others.some((o) => o.date === r.date && lower(o.name) === lower(r.name))) {
    errors.name = 'This holiday is already listed for that date';
  }
  if (kind === 'sites') {
    // each on the Companies list; a switched-off company only where the site already had it
    const field = Array.isArray(r.companies) && (r.companies as string[]).length > 1 ? 'companies' : 'company';
    const had = selfId ? siteCompanies(await getMaster('sites', selfId)) : [];
    const problems: string[] = [];
    for (const code of siteCompanies(item as unknown as Site)) {
      const c = await getCompany(code);
      if (!c) problems.push(`${code} is not on the Companies list`);
      else if (!c.active && !had.includes(c.code)) problems.push(`${c.code} is switched off – choose another company`);
    }
    if (problems.length) errors[field] = problems.join('; ');
  }
  if (kind === 'devices' || kind === 'holidays') {
    const sites = await activeSiteCodes();
    if (kind === 'devices' && !sites.has(String(r.siteCode))) errors.siteCode = 'Choose an active site from the Sites list';
    if (kind === 'holidays') {
      const missing = (r.sites as string[]).filter((s) => !sites.has(s));
      if (missing.length) errors.sites = `Not active sites: ${missing.join(', ')}`;
    }
  }
  fail(errors);
}

/** ?groups= : a JSON array of designation categories (names may contain commas). Bad JSON → 400. */
export function groupsParam(raw: string | undefined): string[] {
  if (!raw) return [];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    throw badRequest('groups must be a JSON list of category names', { fields: { groups: 'Not a JSON list' } });
  }
  if (!Array.isArray(v)) throw badRequest('groups must be a JSON list of category names', { fields: { groups: 'Not a JSON list' } });
  return v.map(lower).filter(Boolean);
}

/**
 * ?category= ?skill= ?group= (one) or ?groups= (any of several, see groupsParam); groups ignore case.
 * Pass `groups` already parsed when matching many rows.
 */
export function designationMatches(
  d: Pick<Designation, 'category' | 'skill' | 'group'>,
  query: Record<string, string | undefined>,
  groups: string[] = groupsParam(query.groups),
): boolean {
  return (
    (!query.category || d.category === query.category) &&
    (!query.skill || d.skill === query.skill) &&
    (!query.group || lower(d.group ?? '') === lower(query.group)) &&
    (!groups.length || groups.includes(lower(d.group ?? '')))
  );
}

export function masterHandlers<K extends MasterKind>(kind: K) {
  const label = MASTER_LABELS[kind].one;
  const idField = MASTER_ID_FIELD[kind];

  const audit = (req: ApiRequest, action: string, item: MasterTypes[K], summary: string, changes?: Record<string, { from: unknown; to: unknown }>) =>
    writeAudit(actorOf(req.user, req.sourceIp), { action: `master.${action}`, entityType: kind.toUpperCase(), entityId: masterId(kind, item), summary, changes });

  const name = (item: MasterTypes[K]) => String((item as unknown as Rec).name ?? masterId(kind, item));

  /**
   * Without page / pageSize: every row (dropdowns). With them: one page of the table, with
   * ?q= search, ?inactive=1 to include switched-off rows, and Site HR limited to own sites.
   */
  const list: Handler = async ({ query, user }) => {
    const items = (await listMaster(kind)).sort(SORT[kind]);
    const paging = optionalPaging(query);
    if (!paging) return { items };
    const search = MASTER_SEARCH_TEXT[kind] as (r: MasterTypes[K]) => string;
    const groups = groupsParam(query.groups);
    const visible = items
      .filter((r) => kind !== 'sites' || user.allSites || user.sites.includes((r as unknown as { code: string }).code))
      // ?site= on devices: the machines of one site (site page)
      .filter((r) => kind !== 'devices' || !query.site || (r as unknown as { siteCode: string }).siteCode === String(query.site).toUpperCase())
      // ?category= ?skill= ?group= on designations (group is matched ignoring case)
      .filter((r) => kind !== 'designations' || designationMatches(r as unknown as Designation, query, groups));
    const matching = visible.filter((r) => matchesSearch(query.q, search(r)));
    const shown = query.inactive === '1' ? matching : matching.filter((r) => r.active);
    return {
      ...paginate(shown, paging),
      activeCount: visible.filter((r) => r.active).length,
      inactiveCount: visible.filter((r) => !r.active).length,
    };
  };

  const create: Handler = async (req) => {
    const { value, errors } = MASTER_VALIDATORS[kind]((req.body ?? {}) as Rec);
    fail(errors);
    const now = new Date().toISOString();
    const item = {
      ...value,
      ...(idField === 'id' ? { id: randomUUID().slice(0, 8) } : {}),
      createdAt: now,
      updatedAt: now,
    } as unknown as MasterTypes[K];
    await checkRules(kind, item, null);
    if (!(await insertMaster(kind, item))) {
      // one serial = one machine: say where the existing one is (even if switched off)
      if (kind === 'devices') {
        const d = (await getMaster('devices', masterId(kind, item)))!;
        throw conflict(`Serial number ${d.serial} is already registered to ${d.name} at ${d.siteCode}${d.active ? '' : ' (switched off)'}. Each biometric machine has its own serial number.`, {
          fields: { serial: `Already used by ${d.name} at ${d.siteCode}` },
        });
      }
      throw conflict(`${label} ${masterId(kind, item)} already exists`, { fields: { [idField]: 'Already in use' } });
    }
    await audit(req, 'create', item, `Added ${label.toLowerCase()} ${name(item)}`);
    return created(item);
  };

  const update: Handler = async (req) => {
    const before = await getMaster(kind, req.params.id);
    if (!before) throw notFound(label);
    const body = (req.body ?? {}) as Rec;
    if (body[idField] !== undefined && String(body[idField]).toUpperCase() !== masterId(kind, before).toUpperCase()) {
      throw badRequest(`${label} ${idField === 'id' ? 'id' : idField} cannot be changed`);
    }
    const { value, errors } = MASTER_VALIDATORS[kind](body, true);
    fail(errors);
    const after = { ...before, ...value, updatedAt: new Date().toISOString() } as MasterTypes[K];
    await checkRules(kind, after, masterId(kind, before));

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [k, v] of Object.entries(value)) {
      const from = (before as unknown as Rec)[k];
      if (JSON.stringify(from) !== JSON.stringify(v)) changes[k] = { from, to: v };
    }
    if (!Object.keys(changes).length) return before;
    if (!(await replaceMaster(kind, after, before.updatedAt))) {
      throw new HttpError(409, 'conflict', 'Someone else changed this record just now. Reload and try again.');
    }
    const switched = 'active' in changes ? (after.active ? ' (switched on)' : ' (switched off)') : '';
    await audit(req, 'update', after, `Updated ${label.toLowerCase()} ${name(after)}${switched}`, changes);
    return after;
  };

  const remove: Handler = async (req) => {
    const before = await getMaster(kind, req.params.id);
    if (!before) throw notFound(label);
    await deleteMaster(kind, req.params.id);
    await audit(req, 'delete', before, `Deleted ${label.toLowerCase()} ${name(before)}`);
    return { deleted: true };
  };

  return { list, create, update, remove };
}

export const sites = masterHandlers('sites');
export const devices = masterHandlers('devices');
export const contractors = masterHandlers('contractors');
export const designations = masterHandlers('designations');
export const holidays = masterHandlers('holidays');
