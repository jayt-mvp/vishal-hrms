/**
 * Creates a Cognito login from the command line – used once to make the first Super Admin
 * (after that, use the Users screen). Cognito emails the temporary password.
 *
 *   npm run auth:create-user -- --email you@company.in --name "Your Name"
 *   npm run auth:create-user -- --email hr@company.in --name "Ravi" --role SITE_HR --sites SITE-A,WORKSHOP
 *
 * Pool id: USER_POOL_ID, else infra/cdk-outputs.json written by `npm run deploy:auth`.
 * Needs AWS credentials allowed to call cognito-idp Admin* on that pool.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ROLE_LABELS, finalSites, validateUserInput, type UserInput } from '@hrms/shared';
import { CognitoDirectory } from '../lib/directory.cognito.ts';
import { HttpError } from '../lib/http.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function poolIdFromOutputs(stage: string): string {
  const file = path.join(ROOT, 'infra/cdk-outputs.json');
  if (!fs.existsSync(file)) return '';
  const out = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Record<string, string>>;
  return out[`VeHrmsAuth-${stage}`]?.UserPoolId ?? '';
}

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string', multiple: true },
      sites: { type: 'string' },
      stage: { type: 'string', default: 'dev' },
    },
  });
  const poolId = process.env.USER_POOL_ID || poolIdFromOutputs(values.stage!);
  if (!poolId) throw new Error('No user pool: set USER_POOL_ID or run `npm run deploy:auth` first');

  const { value, errors } = validateUserInput({
    email: values.email,
    name: values.name,
    roles: values.role?.length ? values.role : ['SUPER_ADMIN'],
    sites: values.sites ? values.sites.split(',') : [],
  });
  const sites = value.roles ? finalSites(value.roles, value.sites ?? []) : { sites: [] };
  const problems = [...Object.values(errors), sites.error].filter(Boolean);
  if (problems.length) throw new Error(problems.join('. '));

  const u = await new CognitoDirectory(poolId).create({ ...(value as UserInput), sites: sites.sites });
  console.log(`Created ${u.email} in ${poolId} as ${u.roles.map((r) => ROLE_LABELS[r]).join(', ')}${u.sites.length ? ` for ${u.sites.join(', ')}` : ''}.`);
  console.log('Cognito has emailed a temporary password. On first sign-in they choose their own.');
}

main().catch((e) => {
  console.error(e instanceof HttpError ? e.message : e);
  process.exit(1);
});
