import { DRAFT_EXPIRY_HOURS, INCOMPLETE_DRAFT_HOURS, draftMissing } from '@hrms/shared';
import { SYSTEM_ACTOR, type AuditActor } from './audit.ts';
import { listEmployeeDocs } from './employeeDocs.ts';
import { deleteDraft, getEmployee, listEmployees, type EmployeeRecord } from './employees.ts';
import { deleteObject } from './storage.ts';

/**
 * Deletes a draft for good with its files (the record, history and Aadhaar / PAN locks go in one
 * transaction – deleteDraft; a leftover file is harmless, so file errors are ignored).
 */
export async function discardDraft(e: EmployeeRecord, actor: AuditActor, summary: string): Promise<void> {
  const others = await listEmployeeDocs(e.id); // read first: their rows go with the record
  await deleteDraft(e, actor, summary);
  const files = [...Object.values(e.docs ?? {}).map((d) => d?.key), ...others.map((d) => d.key)].filter((k): k is string => Boolean(k));
  await Promise.all(files.map((k) => deleteObject(k).catch(() => undefined)));
}

const hoursAgo = (now: Date, h: number) => new Date(now.getTime() - h * 3600_000).toISOString();

/** Why the nightly job removes this draft now, or null to keep it (shared/employees.ts, 10 Dec 2026). */
export function draftExpiry(e: Pick<EmployeeRecord, 'status' | 'rejoin' | 'updatedAt'> & Parameters<typeof draftMissing>[0], now: Date): string | null {
  if (e.status !== 'DRAFT' || e.rejoin) return null;
  const missing = draftMissing(e);
  if (missing.length) return e.updatedAt < hoursAgo(now, INCOMPLETE_DRAFT_HOURS) ? `a registration left without the ${missing.join(', ')}` : null;
  return e.updatedAt < hoursAgo(now, DRAFT_EXPIRY_HOURS) ? `a draft not sent to HO within ${DRAFT_EXPIRY_HOURS} hours of its last change` : null;
}

/**
 * Nightly, with the scheduled exits (handlers/exitSweep.ts, 00:05 IST): removes registrations left without the basics (missed by the form's own discard – a
 * crash, no network) and drafts not sent to HO within DRAFT_EXPIRY_HOURS. Frees their Aadhaar / PAN
 * locks so the person can be registered again. Safe to run any number of times.
 */
export async function removeExpiredDrafts(now = new Date()): Promise<{ removed: { id: string; why: string }[]; failed: { id: string; error: string }[] }> {
  const out = { removed: [] as { id: string; why: string }[], failed: [] as { id: string; error: string }[] };
  const drafts = await listEmployees(null, 'DRAFT', { incomplete: true });
  for (const d of drafts.filter((x) => draftExpiry(x, now))) {
    try {
      const e = await getEmployee(d.id); // the full record: its Aadhaar / PAN locks go too
      const why = e && draftExpiry(e, now); // re-checked: it may have been worked on since
      if (!e || !why) continue;
      await discardDraft(e, SYSTEM_ACTOR, `Removed ${why}${e.name ? ` (${e.name})` : ''}`);
      out.removed.push({ id: e.id, why });
    } catch (err) {
      out.failed.push({ id: d.id, error: (err as Error).message });
    }
  }
  return out;
}
