/**
 * Loads the standard designation list (backend/src/seed/designationList.ts, from
 * "REV. Designation List.xlsx") into the designations master of the tables named by TABLE_PREFIX.
 *
 *   npm run masters:seed-designations -- --dry-run   # show what would change
 *   npm run masters:seed-designations                # add / update
 *
 * Safe to re-run. Existing designations not on the list are left alone.
 */
import { parseArgs } from 'node:util';
import { config } from '../lib/config.ts';
import { printSeedReport, seedDesignations } from '../seed/designations.ts';

async function main() {
  const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });
  const dryRun = values['dry-run']!;
  console.log(`[designations] tables ${config.tablePrefix}-*${dryRun ? ' (dry run – nothing is saved)' : ''}`);
  printSeedReport(await seedDesignations({ dryRun }), dryRun);
}

main().catch((e) => {
  console.error('[designations] failed:', (e as Error).message);
  process.exit(1);
});
