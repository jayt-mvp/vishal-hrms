/**
 * Checks the module tables before the local server starts, and seeds an empty database. The tables
 * of the dev / prod stages are made by CDK (infra), so in AWS this never creates one – a wrong
 * TABLE_PREFIX fails here instead of leaving a third set of tables (08 Dec 2026). Safe to re-run.
 */
import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { ensureTables } from '../lib/ensureTable.ts';
import { config } from '../lib/config.ts';
import { ddbRaw, T } from '../lib/db.ts';
import { LocalDirectory } from '../lib/directory.local.ts';
import { DEV_USERS } from './devUsers.ts';
import { listMaster } from '../lib/masters.ts';
import { printSeedReport, seedDesignations } from '../seed/designations.ts';

/** AUTH_MODE=dev: make sure the Super Admin can sign in when the table has no logins yet. */
async function seedDevUsers() {
  if (config.authMode !== 'dev') return;
  const dir = new LocalDirectory();
  if ((await dir.list()).length) return;
  for (const { sub, ...u } of DEV_USERS) await dir.create(u, sub, true);
  console.log(`[db] added the Super Admin login (${DEV_USERS.map((u) => u.email).join(', ')}); password = LOCAL_DEV_PASSWORD`);
}

/** A new database starts with the standard designation list; after that it is kept on Masters → Designations. */
async function seedDesignationList() {
  if ((await listMaster('designations')).length) return;
  printSeedReport(await seedDesignations(), false);
}

async function main() {
  if (config.dynamoEndpoint) {
    for (const { table, result } of await ensureTables()) console.log(`[db] table ${table} ${result}`);
  } else {
    const missing: string[] = [];
    for (const name of Object.values(T)) {
      try {
        await ddbRaw.send(new DescribeTableCommand({ TableName: name }));
      } catch (e) {
        if ((e as Error).name === 'ResourceNotFoundException') missing.push(name);
        else throw e;
      }
    }
    if (missing.length) throw new Error(`no such table(s): ${missing.join(', ')} – TABLE_PREFIX must be a deployed stage (ve-hrms-dev or ve-hrms-prod); deploy it with \`npm run deploy\``);
    console.log(`[db] ${Object.keys(T).length} tables found (${config.tablePrefix}-*)`);
  }
  await seedDevUsers();
  await seedDesignationList();
}

main().catch((e) => {
  console.error(`[db] init failed – check AWS credentials for profile "${process.env.AWS_PROFILE || 'default'}"\n`, e);
  process.exit(1);
});
