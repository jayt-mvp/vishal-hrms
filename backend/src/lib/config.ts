const env = process.env;

/** True when running inside AWS Lambda. Dev-only shortcuts are refused there. */
export const inLambda = Boolean(env.AWS_LAMBDA_FUNCTION_NAME);

function pick<T extends string>(name: string, value: string | undefined, allowed: readonly T[], fallback: T): T {
  const v = (value ?? fallback) as T;
  if (!allowed.includes(v)) throw new Error(`${name} must be one of ${allowed.join(', ')}`);
  return v;
}

export const config = {
  region: env.AWS_REGION || 'ap-south-1',
  /** Module tables are `<tablePrefix>-<module>` (lib/table.ts). TABLE_NAME is the old name of this setting. */
  tablePrefix: env.TABLE_PREFIX || env.TABLE_NAME || 'hrms-local',
  authMode: inLambda ? 'cognito' : pick('AUTH_MODE', env.AUTH_MODE, ['dev', 'cognito'] as const, 'dev'),
  storageMode: pick('STORAGE_MODE', env.STORAGE_MODE, ['local', 's3'] as const, inLambda ? 's3' : 'local'),
  cryptoMode: pick('CRYPTO_MODE', env.CRYPTO_MODE, ['local', 'kms'] as const, inLambda ? 'kms' : 'local'),
  docsBucket: env.DOCS_BUCKET || '',
  piiKeyId: env.PII_KMS_KEY_ID || '',
  hmacKeyId: env.HMAC_KMS_KEY_ID || '',
  localCryptoKey: env.LOCAL_CRYPTO_KEY || 'dev-only-change-me-32-bytes-minimum!!',
  hmacSecret: env.HMAC_SECRET || 'dev-only-hmac-secret',
  /** AUTH_MODE=dev only: the password every local login uses (Cognito handles passwords in AWS). */
  localDevPassword: env.LOCAL_DEV_PASSWORD || 'VeHrms@Local1',
  punchSyncFunction: env.PUNCH_SYNC_FUNCTION || '',
  /** Needed for AUTH_MODE=cognito (Lambda gets it from CDK; locally from .env / infra/cdk-outputs.json). */
  userPoolId: env.USER_POOL_ID || '',
  /** Local server only: checks the ID token audience the way API Gateway does in AWS. */
  userPoolClientId: env.USER_POOL_CLIENT_ID || '',
  apiPort: Number(env.API_PORT || 4000),
  /** DynamoDB Local (the tests – `npm test` starts it in Docker); empty = DynamoDB in AWS */
  dynamoEndpoint: env.DYNAMODB_ENDPOINT || '',
};

/**
 * AWS has two environments only, dev and prod (08 Dec 2026): tables ve-hrms-dev-* / ve-hrms-prod-*,
 * made by CDK. A local server pointed at them must store data the way the Lambda does – PII sealed
 * with the stage's KMS key and files in its bucket – or the deployed app could not read what it wrote.
 */
export const DEPLOYED_PREFIX = /^ve-hrms-(dev|prod)$/;
export const usesDeployedTables = !config.dynamoEndpoint && DEPLOYED_PREFIX.test(config.tablePrefix);
if (usesDeployedTables && !inLambda) {
  const missing = [
    config.cryptoMode !== 'kms' && 'CRYPTO_MODE=kms',
    !config.piiKeyId && 'PII_KMS_KEY_ID (PiiKeyArn output)',
    !config.hmacKeyId && 'HMAC_KMS_KEY_ID (HmacKeyArn output)',
    config.storageMode !== 's3' && 'STORAGE_MODE=s3',
    !config.docsBucket && 'DOCS_BUCKET (DocsBucketName output)',
  ].filter(Boolean);
  if (missing.length) throw new Error(`TABLE_PREFIX=${config.tablePrefix} is a deployed stage – also set ${missing.join(', ')} in .env`);
}
if (inLambda && config.dynamoEndpoint) throw new Error('DYNAMODB_ENDPOINT is for local tests only');

if (inLambda && (config.storageMode !== 's3' || config.cryptoMode !== 'kms')) {
  throw new Error('Lambda must use STORAGE_MODE=s3 and CRYPTO_MODE=kms');
}
