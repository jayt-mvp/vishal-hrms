import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { config } from './config.ts';
import { MODULES, tableName, type ModuleTable } from './table.ts';

/**
 * DynamoDB in AWS (credentials from AWS_PROFILE locally, the Lambda role in AWS) – or, for the
 * tests only, DynamoDB Local at DYNAMODB_ENDPOINT (any credentials do).
 */
export const ddbRaw = new DynamoDBClient(
  config.dynamoEndpoint
    ? { region: config.region, endpoint: config.dynamoEndpoint, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } }
    : { region: config.region },
);

export const ddb = DynamoDBDocumentClient.from(ddbRaw, {
  marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
});

/** Table name per module, e.g. T.employees = 've-hrms-dev-employees'. */
export const T = Object.fromEntries(MODULES.map((m) => [m, tableName(config.tablePrefix, m)])) as Record<ModuleTable, string>;

/** Opaque pagination cursor helpers. */
export const encodeCursor = (k?: Record<string, unknown>) =>
  k ? Buffer.from(JSON.stringify(k)).toString('base64url') : undefined;
export function decodeCursor(c?: string): Record<string, unknown> | undefined {
  if (!c) return undefined;
  try {
    return JSON.parse(Buffer.from(c, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}
