import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { employeePhoto, istDate, MAX_REJOIN_BATCH, rejoinDojProblem, REJOIN_DOCS, STATUS_LABELS, type DocType, type Employee, type ServicePeriod } from '@hrms/shared';
import { ddb, T } from '../lib/db.ts';
import { getEmployee, publicEmployee, saveEmployee, type EmployeeRecord } from '../lib/employees.ts';
import { withEndedPeriod } from '../lib/servicePeriods.ts';
import { conflict, HttpError, type Handler } from '../lib/http.ts';
import { getMaster } from '../lib/masters.ts';
import { key } from '../lib/table.ts';
import { actor, describe, fail, load, now } from './employees.ts';
import { uinOf } from '../lib/companies.ts';
import { getShift } from './shifts.ts';

/**
 * Rejoin (05 Dec 2026, plan.md 2.1b). Shutdown jobs need 100–300 people; after the job they exit,
 * and at the next shutdown many of the same people come back. Their record, documents and GP
 * number are kept: "Start rejoin" puts each one back to Draft with the new joining date, moves the
 * period that ended into the service history and asks only for new medical and police
 * certificates. Everything else stays filled in and can be corrected. HO approves every rejoin;
 * the GP number does not change. "Cancel rejoin" puts the record back exactly as it was.
 */

export interface RejoinResult {
  /** what was asked for: the id or the GP number as typed */
  ref: string;
  id?: string;
  uin?: string;
  name?: string;
  siteCode?: string;
  /** passport photograph upload time, for the profile picture in the list */
  photo?: string;
  ok: boolean;
  error?: string;
}

const dateRe = /^\d{4}-\d{2}-\d{2}$/;

/** Employee numbers as typed ("gp4512", "GP004512", "vp12" – any company's series) → employee id, through the number's lock. */
async function idForUin(typed: string): Promise<{ id?: string; uin: string }> {
  const found = await uinOf(typed);
  if (!found) return { uin: typed.toUpperCase() };
  const { uin } = found;
  const g = await ddb.send(new GetCommand({ TableName: T.registry, Key: key.guard('UIN', uin) }));
  return { id: g.Item ? String(g.Item.employeeId) : undefined, uin };
}

/** Runs `fn` over `items`, a few at a time (a crew of 300 should not take 300 round trips in a row). */
async function pool<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const at = i++;
        out[at] = await fn(items[at]);
      }
    }),
  );
  return out;
}

/** The record as it goes back to Draft for the rejoin. */
export function rejoinDraft(
  e: EmployeeRecord,
  o: { doj: string; siteCode: string; company: string; shiftId: string; by: string; byName: string; at: string; workHistory: ServicePeriod[] },
): EmployeeRecord {
  const lastExit = { date: e.exit?.date ?? '', reason: e.exit?.reason ?? '' };
  const { rejoinSnapshot: _old, ...snapshot } = e;
  const docs = { ...e.docs };
  for (const d of REJOIN_DOCS) delete docs[d as DocType];
  return {
    ...e,
    status: 'DRAFT',
    // the period that ended is normally written at exit; records exited before 05 Dec 2026 get it here
    previousService: o.workHistory,
    rejoin: { startedAt: o.at, by: o.by, byName: o.byName, lastExit, fromSite: e.siteCode, changed: [] },
    rejoinSnapshot: snapshot,
    doj: o.doj,
    siteCode: o.siteCode,
    company: o.company as Employee['company'],
    shiftId: o.shiftId,
    exit: null,
    approval: null,
    rejection: null,
    medicalDate: '',
    medicalExpiry: '',
    policeDate: '',
    policeExpiry: '',
    docs,
    // counted again for this rejoin (the earlier ones stay in the history and in the saved copy)
    submitCount: 0,
    rejectCount: 0,
    submittedAt: '',
    updatedAt: o.at,
  };
}

/**
 * POST /api/employees/rejoin { ids?: string[], uins?: string[] | string, doj, siteCode?, shiftId?, dryRun? }
 * One person or a whole crew (at most MAX_REJOIN_BATCH). Each is checked on its own; one that
 * cannot rejoin (not exited, another site, …) is reported and the rest go ahead.
 * dryRun: only checks and returns who would be included (used to confirm pasted GP numbers).
 */
export const start: Handler = async (req) => {
  const b = (req.body ?? {}) as { ids?: unknown; uins?: unknown; doj?: unknown; siteCode?: unknown; shiftId?: unknown; dryRun?: unknown };
  const ids = Array.isArray(b.ids) ? b.ids.map(String).filter(Boolean) : [];
  const uins = (Array.isArray(b.uins) ? b.uins.map(String) : String(b.uins ?? '').split(/[\s,;]+/)).map((u) => u.trim()).filter(Boolean);
  const dryRun = b.dryRun === true;
  const doj = String(b.doj ?? '');
  const siteCode = String(b.siteCode ?? '').trim().toUpperCase();
  const shiftId = String(b.shiftId ?? '').trim();
  const today = istDate();

  const errs: Record<string, string | undefined> = {};
  const total = new Set([...ids, ...uins.map((u) => u.toUpperCase())]).size;
  if (!total) errs.people = 'Pick the employees, or paste their GP numbers';
  else if (total > MAX_REJOIN_BATCH) errs.people = `At most ${MAX_REJOIN_BATCH} people at a time`;
  if (!dryRun || doj) {
    if (!dateRe.test(doj)) errs.doj = 'Enter the new date of joining';
    else if (rejoinDojProblem(doj, '', today)) errs.doj = rejoinDojProblem(doj, '', today);
  }
  let company = '';
  if (siteCode) {
    const site = await getMaster('sites', siteCode);
    if (!site || !site.active) errs.siteCode = 'Choose an active site';
    else if (!req.user.allSites && !req.user.sites.includes(site.code)) errs.siteCode = 'You can only bring people back to your own sites';
    else company = site.company;
  }
  if (shiftId) {
    const sh = await getShift(shiftId);
    if (!sh || !sh.active) errs.shiftId = 'Choose an active shift';
    else if (!siteCode) errs.shiftId = 'Choose the site with the shift';
    else if (sh.siteCode !== siteCode) errs.shiftId = `That shift belongs to ${sh.siteCode}, not ${siteCode}`;
  }
  fail(errs);

  // GP numbers → ids (duplicates – the same person picked and pasted – count once)
  const refs: { ref: string; id?: string; uin?: string }[] = ids.map((id) => ({ ref: id, id }));
  for (const u of new Set(uins.map((x) => x.toUpperCase()))) {
    const r = await idForUin(u);
    refs.push({ ref: u, id: r.id, uin: r.uin });
  }
  const seen = new Set<string>();

  const results = await pool(refs, 8, async (r): Promise<RejoinResult> => {
    if (!r.id) return { ref: r.ref, uin: r.uin, ok: false, error: 'No employee has this GP number' };
    if (seen.has(r.id)) return { ref: r.ref, id: r.id, ok: false, error: 'Listed twice' };
    seen.add(r.id);
    const e = await getEmployee(r.id);
    if (!e) return { ref: r.ref, ok: false, error: 'Not found' };
    const who = { ref: r.ref, id: e.id, uin: e.uin, name: e.name, siteCode: e.siteCode, photo: employeePhoto(e) || undefined };
    if (!req.user.allSites && !req.user.sites.includes(e.siteCode)) return { ...who, name: undefined, ok: false, error: `Belongs to ${e.siteCode}, which is not one of your sites` };
    if (e.status !== 'EXITED') return { ...who, ok: false, error: e.rejoin ? 'Already rejoining' : `Is ${STATUS_LABELS[e.status].toLowerCase()} – only exited employees can rejoin` };
    if (e.removed) return { ...who, ok: false, error: 'Removed from the lists by the Super Admin' };
    if (doj) {
      const problem = rejoinDojProblem(doj, e.exit?.date ?? '', today);
      if (problem) return { ...who, ok: false, error: `Joining date: ${problem.toLowerCase()}` };
    }
    if (dryRun) return { ...who, ok: true };
    const to = siteCode || e.siteCode;
    const at = now();
    const next = rejoinDraft(e, {
      workHistory: await withEndedPeriod(e, { date: e.exit?.date ?? '', reason: e.exit?.reason ?? '' }),
      doj,
      siteCode: to,
      company: company || e.company,
      // another site: its shift (or none yet – chosen on the form); same site: same shift unless one was picked
      shiftId: shiftId || (to === e.siteCode ? e.shiftId : ''),
      by: req.user.sub,
      byName: req.user.name,
      at,
    });
    const moved = to !== e.siteCode ? ` at ${to} (was ${e.siteCode})` : '';
    try {
      await saveEmployee({
        before: e,
        after: next,
        actor: actor(req),
        condition: { expression: '#st = :exited', values: { ':exited': 'EXITED' }, names: { '#st': 'status' } },
        history: {
          action: 'rejoin',
          summary: `Rejoin started – joining again on ${doj}${moved}. New medical and police certificates needed.`,
          remarks: `Previous period ${e.doj || '?'} to ${e.exit?.date || '?'}${e.exit?.reason ? ` (${e.exit.reason})` : ''}`,
        },
        audit: { action: 'employee.rejoin', summary: `Started the rejoin of ${describe(e)} from ${doj}${moved}`, meta: { doj, siteCode: to, lastExit: e.exit?.date ?? '' } },
      });
      return { ...who, siteCode: to, ok: true };
    } catch (err) {
      return { ...who, ok: false, error: err instanceof HttpError ? err.message : 'Could not save – try again' };
    }
  });

  const done = results.filter((r) => r.ok).length;
  return { dryRun, started: dryRun ? 0 : done, ok: done, failed: results.length - done, results };
};

/**
 * POST /api/employees/{id}/rejoin/cancel – the person is not coming back after all: the record is
 * put back exactly as it was before "Start rejoin" (Exited, same dates and documents). Any new
 * certificate already uploaded stays in the history. Not while HO has it (reject it first).
 */
export const cancel: Handler = async (req) => {
  const before = await load(req);
  if (!before.rejoin || !before.rejoinSnapshot) throw conflict('This employee is not rejoining');
  if (before.status === 'PENDING_APPROVAL') throw conflict('The rejoin is with HO for approval – it can be cancelled once HO sends it back');
  if (before.status !== 'DRAFT' && before.status !== 'REJECTED') throw conflict(`Cannot cancel – this rejoin is ${STATUS_LABELS[before.status].toLowerCase()}`);
  const reason = String((req.body as { reason?: unknown } | undefined)?.reason ?? '').trim().replace(/\s+/g, ' ').slice(0, 300);
  const at = now();
  const next: EmployeeRecord = { ...(before.rejoinSnapshot as EmployeeRecord), rejoin: null, updatedAt: at };
  delete next.rejoinSnapshot;
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: { action: 'rejoin-cancel', summary: 'Rejoin cancelled – back to Exited as before', remarks: reason || undefined },
    audit: { action: 'employee.rejoin.cancel', summary: `Cancelled the rejoin of ${describe(before)}`, meta: { reason } },
  });
  return publicEmployee(next);
};
