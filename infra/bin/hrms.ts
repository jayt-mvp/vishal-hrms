import { App } from 'aws-cdk-lib';
import { AuthStack } from '../lib/auth-stack.ts';
import { HrmsStack } from '../lib/hrms-stack.ts';

const app = new App();
// two environments only (08 Dec 2026): dev and prod – `-c stage=prod` for production
const STAGES = ['dev', 'prod'];
const stage = String(app.node.tryGetContext('stage') ?? 'dev');
if (!STAGES.includes(stage)) throw new Error(`stage must be one of ${STAGES.join(', ')} (got "${stage}")`);
const region = String(app.node.tryGetContext('region') ?? 'ap-south-1');
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region };
const tags = { project: 've-hrms', stage };

// Deploy on its own first: `npm run deploy:auth`
const auth = new AuthStack(app, `VeHrmsAuth-${stage}`, {
  stage,
  env,
  tags,
  description: `VE HRMS (${stage}) – Cognito user pool and role groups`,
});

new HrmsStack(app, `VeHrms-${stage}`, {
  stage,
  env,
  tags,
  userPool: auth.userPool,
  webClient: auth.webClient,
  loginDomain: auth.loginDomain,
  description: `VE HRMS (${stage}) – onboarding, KYC, attendance, payroll`,
});
