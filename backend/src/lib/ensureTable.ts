import { CreateTableCommand, DescribeTableCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { config } from './config.ts';
import { ddbRaw } from './db.ts';
import { MODULE_TABLES, MODULES, tableName, type ModuleTable, type TableDef } from './table.ts';

/**
 * Creates any missing module table (same keys/GSIs as infra). Used by `npm run db:init` and the tests.
 * Returns each table's name and 'exists' | 'created'. Retries briefly on passing errors.
 */
export async function ensureTables(prefix = config.tablePrefix): Promise<{ table: string; result: 'exists' | 'created' }[]> {
  return Promise.all(MODULES.map(async (m) => ({ table: tableName(prefix, m), result: await ensureTable(prefix, m) })));
}

async function ensureTable(prefix: string, module: ModuleTable): Promise<'exists' | 'created'> {
  const name = tableName(prefix, module);
  for (let i = 0; i < 20; i++) {
    try {
      const d = await ddbRaw.send(new DescribeTableCommand({ TableName: name }));
      const def: TableDef = MODULE_TABLES[module];
      const want = [def.pk, ...(def.sk ? [def.sk] : [])].join(',');
      const have = (d.Table?.KeySchema ?? []).map((k) => k.AttributeName).join(',');
      if (have !== want) throw new KeySchemaError(`table ${name} has keys (${have}), expected (${want}) – migrate it with scripts/split-tables.ts`);
      return 'exists';
    } catch (e) {
      if (e instanceof KeySchemaError) throw e;
      if ((e as Error).name === 'ResourceNotFoundException') break;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  try {
    await create(name, module);
  } catch (e) {
    // another process (e.g. a parallel test file) is creating it right now
    if ((e as Error).name !== 'ResourceInUseException') throw e;
  }
  await waitUntilTableExists({ client: ddbRaw, maxWaitTime: 60 }, { TableName: name });
  return 'created';
}

export class KeySchemaError extends Error {
  override name = 'KeySchemaError';
}

function create(name: string, module: ModuleTable) {
  const def: TableDef = MODULE_TABLES[module];
  const gsis = def.gsis;
  const keys = [def.pk, ...(def.sk ? [def.sk] : [])];
  const attrs = new Set([...keys, ...gsis.flatMap((g) => [g.pk, g.sk])]);
  return ddbRaw.send(
    new CreateTableCommand({
      TableName: name,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [...attrs].map((a) => ({ AttributeName: a, AttributeType: 'S' })),
      KeySchema: keys.map((k, i) => ({ AttributeName: k, KeyType: i ? 'RANGE' : 'HASH' })),
      ...(gsis.length
        ? {
            GlobalSecondaryIndexes: gsis.map((g) => ({
              IndexName: g.name,
              KeySchema: [
                { AttributeName: g.pk, KeyType: 'HASH' },
                { AttributeName: g.sk, KeyType: 'RANGE' },
              ],
              Projection: { ProjectionType: 'ALL' },
            })),
          }
        : {}),
    }),
  );
}
