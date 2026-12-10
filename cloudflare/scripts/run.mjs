// Usage: node scripts/run.mjs <dev|deploy> [prod]
// Reads the AWS stack outputs written by `npm run deploy` (infra/cdk-outputs[-prod].json), writes
// frontend/dist/config.json (the Cognito ids the SPA loads at start-up) and runs wrangler with
// the stage's API address. Run `npm run build` first.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const [cmd, stage = 'dev'] = process.argv.slice(2);
if (!['dev', 'deploy'].includes(cmd) || !['dev', 'prod'].includes(stage)) {
  console.error('usage: run.mjs <dev|deploy> [prod]');
  process.exit(1);
}

const dist = join(root, 'frontend/dist');
if (!existsSync(join(dist, 'index.html'))) {
  console.error('frontend/dist is missing – run `npm run build` first');
  process.exit(1);
}
const outputsFile = join(root, 'infra', stage === 'prod' ? 'cdk-outputs-prod.json' : 'cdk-outputs.json');
if (!existsSync(outputsFile)) {
  console.error(`${outputsFile} is missing – deploy the AWS stacks first (npm run ${stage === 'prod' ? 'deploy:prod' : 'deploy'})`);
  process.exit(1);
}
const outputs = JSON.parse(readFileSync(outputsFile, 'utf8'));
const auth = outputs[`VeHrmsAuth-${stage}`];
const app = outputs[`VeHrms-${stage}`];
if (!auth || !app) {
  console.error(`${outputsFile} has no VeHrmsAuth-${stage} / VeHrms-${stage} outputs`);
  process.exit(1);
}

writeFileSync(
  join(dist, 'config.json'),
  JSON.stringify(
    {
      authMode: 'cognito',
      region: auth.Region,
      userPoolId: auth.UserPoolId,
      userPoolClientId: auth.UserPoolClientId,
      loginDomain: auth.LoginDomain,
      stage,
      identityPoolId: app.IdentityPoolId,
      docsBucket: app.DocsBucketName,
    },
    null,
    2,
  ),
);
console.log(`wrote frontend/dist/config.json (${stage})`);

const args = ['wrangler', cmd, '--var', `API_ORIGIN:${app.ApiUrl}`];
if (cmd === 'deploy') args.push('--name', `vehrms-${stage}`);
const r = spawnSync('npx', args, { cwd: join(root, 'cloudflare'), stdio: 'inherit' });
process.exit(r.status ?? 1);
