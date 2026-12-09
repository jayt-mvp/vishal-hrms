import { randomUUID } from 'node:crypto';
import { validateDesignation, type Designation } from '@hrms/shared';
import { SYSTEM_ACTOR, writeAudit, type AuditActor } from '../lib/audit.ts';
import { insertMaster, listMaster, replaceMaster } from '../lib/masters.ts';
import { DESIGNATION_SEED } from './designationList.ts';

/**
 * Loads the standard designation list (designationList.ts) into the designations master.
 * Safe to re-run: rows are matched by name (ignoring case and spacing).
 *  - not in the master yet → added
 *  - in the master with a different grade / skill / category → updated to the list (and switched on)
 *  - designations in the master that are not on the list are left as they are (reported, so HR can switch them off)
 * Every add / update is written to the audit trail like a change made on the Masters screen.
 */

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export interface SeedReport {
  added: string[];
  updated: { name: string; changes: Record<string, { from: unknown; to: unknown }> }[];
  unchanged: number;
  notOnList: string[];
}

export async function seedDesignations(opts: { dryRun?: boolean; actor?: AuditActor } = {}): Promise<SeedReport> {
  const actor = opts.actor ?? SYSTEM_ACTOR;
  const existing = new Map((await listMaster('designations')).map((d) => [norm(d.name), d]));
  const report: SeedReport = { added: [], updated: [], unchanged: 0, notOnList: [] };
  const seen = new Set<string>();

  for (const [name, category, skill, group] of DESIGNATION_SEED) {
    const { value, errors } = validateDesignation({ name, category, skill, group, active: true });
    if (Object.keys(errors).length) throw new Error(`Designation list row "${name}": ${Object.values(errors).join('. ')}`);
    const k = norm(name);
    if (seen.has(k)) throw new Error(`Designation list has "${name}" twice`);
    seen.add(k);

    const now = new Date().toISOString();
    const before = existing.get(k);
    if (!before) {
      const item = { ...value, id: randomUUID().slice(0, 8), createdAt: now, updatedAt: now } as Designation;
      report.added.push(item.name);
      if (opts.dryRun) continue;
      if (!(await insertMaster('designations', item))) throw new Error(`Could not add ${item.name} (id clash) – run again`);
      await writeAudit(actor, { action: 'master.create', entityType: 'DESIGNATIONS', entityId: item.id, summary: `Added designation ${item.name} (standard designation list)` });
      continue;
    }

    // the saved name keeps its own spelling / case; only the classification follows the list
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const f of ['category', 'skill', 'group', 'active'] as const) {
      const from = before[f] ?? (f === 'group' ? '' : undefined);
      if (from !== value[f]) changes[f] = { from, to: value[f] };
    }
    if (!Object.keys(changes).length) {
      report.unchanged++;
      continue;
    }
    report.updated.push({ name: before.name, changes });
    if (opts.dryRun) continue;
    const after: Designation = { ...before, category, skill, group: value.group ?? '', active: true, updatedAt: now };
    if (!(await replaceMaster('designations', after, before.updatedAt))) throw new Error(`${before.name} was changed by someone else just now – run again`);
    await writeAudit(actor, { action: 'master.update', entityType: 'DESIGNATIONS', entityId: after.id, summary: `Updated designation ${after.name} (standard designation list)`, changes });
  }

  report.notOnList = [...existing.entries()].filter(([k, d]) => !seen.has(k) && d.active).map(([, d]) => d.name).sort();
  return report;
}

export function printSeedReport(r: SeedReport, dryRun: boolean): void {
  const verb = dryRun ? 'would be' : '';
  console.log(`[designations] ${r.added.length} ${verb} added, ${r.updated.length} ${verb} updated, ${r.unchanged} already up to date`.replace(/\s+/g, ' '));
  for (const n of r.added) console.log(`  + ${n}`);
  for (const u of r.updated) console.log(`  ~ ${u.name}: ${Object.entries(u.changes).map(([f, c]) => `${f} ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`).join(', ')}`);
  if (r.notOnList.length) console.log(`[designations] active but not on the standard list (left as they are – switch off on Masters → Designations if not needed):\n  ${r.notOnList.join('\n  ')}`);
}
