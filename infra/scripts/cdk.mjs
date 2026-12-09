// Runs the CDK CLI with AWS_PROFILE / AWS_REGION taken from the repo's .env, because the CDK CLI
// does not read .env itself. A value already set in the shell wins:
//   AWS_PROFILE=other npm run deploy:auth
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const infra = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(infra, '..', '.env');
const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const env = { ...process.env };
for (const k of ['AWS_PROFILE', 'AWS_REGION']) {
  const v = fromFile[k]?.trim();
  if (!env[k] && v) env[k] = v;
}
console.log(`[cdk] AWS profile: ${env.AWS_PROFILE || 'default'}${fromFile.AWS_PROFILE && !process.env.AWS_PROFILE ? ' (from .env)' : ''}`);

const r = spawnSync('npx', ['cdk', ...process.argv.slice(2)], { cwd: infra, env, stdio: 'inherit' });
process.exit(r.status ?? 1);
