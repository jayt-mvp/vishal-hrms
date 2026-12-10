# VE HRMS

Onboarding, KYC approval, biometric attendance and payroll for **Vishal Enterprise** and
**Vrishal Engineering Pvt. Ltd.** The phase-wise build plan is in [plan.md](plan.md).

## Monorepo

| Folder | What | Tech |
|---|---|---|
| `shared/` | Roles & permission matrix, REST route list, validators (Aadhaar Verhoeff, PAN, IFSC, mobile, age 18–58), IST dates, GP number format | TypeScript |
| `backend/` | One API Lambda (router for every REST route), punch-sync Lambda, DynamoDB / S3 / KMS access, audit trail, local dev server | Node 22, AWS SDK v3 |
| `frontend/` | Admin panel | React 19, Vite, Mantine, TanStack Query, React Router, Amplify Auth |
| `infra/` | Cognito, DynamoDB, S3, KMS, Lambda, API Gateway REST, EventBridge (hourly sync); the web app is hosted on Cloudflare | AWS CDK v2 |
| `cloudflare/` | Hosts the built web app on Cloudflare (static files) and a small Worker that forwards `/api/*` to API Gateway | Wrangler |
| `legacy/` | Earlier DigiLocker self-onboarding prototype (not used by the new app) | Express |

## Run locally

Needs Node 22+ and AWS credentials for the dev account (`aws configure --profile work@cbs`).
The data lives in real DynamoDB tables in AWS (`ap-south-1`); there is no local database.

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run dev
```

Opens on http://localhost:5173. The local server uses the **dev** stage's data in AWS – the
`ve-hrms-dev-*` tables, its documents bucket and its KMS keys (`TABLE_PREFIX`, `DOCS_BUCKET`,
`PII_KMS_KEY_ID`, `HMAC_KMS_KEY_ID` in `.env`, from `infra/cdk-outputs.json`) – so what you do locally
is what the deployed dev site shows. It checks the tables exist and never creates tables in AWS:
there are only two environments, `dev` and `prod`, both made by CDK (`npm run deploy` for dev,
`npm run deploy:prod` for prod – its outputs go to `infra/cdk-outputs-prod.json`). It runs the API Lambda behind a local HTTP server on port 4000
and starts Vite. With `AUTH_MODE=dev` you sign in with email and `LOCAL_DEV_PASSWORD` instead of Cognito.

Tests (`npm test`) run on DynamoDB Local in Docker – the `amazon/dynamodb-local` image, started
for you as the container `ve-hrms-dynamodb-test` – never on AWS tables.

If ports 5173/4000 are taken (for example by another checkout), move them:

```bash
WEB_PORT=5183 API_PORT=4100 npm run dev
```

Trigger the punch-sync Lambda locally (stand-in for the hourly schedule):

```bash
curl -X POST localhost:4000/local/punch-sync
```

Other commands:

```bash
npm test
```

Tests use their own `ve-hrms-test-*` tables in AWS (created on the first run), never the dev tables.

```bash
npm run typecheck
```

```bash
npm run synth
```

## Sign-in and roles (Cognito)

- **Roles are Cognito groups:** `SITE_HR`, `HO_TEAM`, `HO_HR_ADMIN`, `SUPER_ADMIN`, `SALARY`.
  Site HR's sites are in the `custom:sites` attribute, which only admins can change.
- **No self sign-up.** The Super Admin creates logins on **Users** (Administration menu). Cognito
  emails a temporary password; the user picks their own at first sign-in.
- **Sign-in happens on the app's own pages** (`/login`, `/forgot-password`), in the VE look.
  Amplify sends what the user types to Cognito (SRP – the password itself never leaves the
  browser); Cognito checks it and issues the session. The same card handles the first-login
  password change and authenticator codes. Nothing redirects to the Cognito domain.
- **Once signed in**, the user menu has **Change password** and **My account** (two-step
  verification with an authenticator app, sign out everywhere).
- The Cognito-hosted login page (domain + VE branding in `infra/lib/auth-stack.ts`) is still
  deployed but the app no longer uses it.

| Route | What it does |
|---|---|
| `/` | Dashboard if signed in, otherwise redirects to `/login` |
| `/login` | Email + password (then first-login new password / authenticator code if Cognito asks). `?next=/page` returns there afterwards |
| `/forgot-password` | Email → code from email + new password |
| `/logout` | Signs out, then `/signed-out` |
| `/signed-out` | "You are signed out" with Sign in again |
| `/signup` | No self sign-up: explains how to get a login and opens a pre-filled "please create my login" email to `VITE_ACCESS_REQUEST_EMAIL` |
| `/account/password` | Change password while signed in |

Any other page opened while signed out goes to `/login?next=<that page>`.
- **Changes apply at once.** Changing a user's role or sites, disabling them or resetting their
  password signs them out everywhere and the API refuses their older tokens.
- **Guards:** a Super Admin cannot disable themselves or remove their own Super Admin role.
- Every user change is in the audit trail.

## How access control works

- `shared/src/permissions.ts` is the permission matrix from plan.md 1.1.
- `shared/src/routes.ts` lists every REST route with the permission it needs. The backend router
  dispatches from it, and CDK creates one API Gateway resource per route from the same list.
- API Gateway's Cognito authorizer rejects calls without a valid token (401). The Lambda then
  checks the permission (403) and data rules such as "Site HR: own sites only".
- The React menu is built from the user's permissions, but the API is the real gate.
- Local `AUTH_MODE=dev` sends only the chosen login's id; the API reads its role and sites from a
  local stand-in for Cognito (DynamoDB), so permission checks behave the same as in AWS.

## Deploy to AWS

There are two stacks: `VeHrmsAuth-<stage>` (Cognito only) and `VeHrms-<stage>` (everything else).
Region defaults to `ap-south-1` (Mumbai); stage defaults to `dev` (`-c stage=prod` for production).
The CDK scripts use `AWS_PROFILE` from `.env` (the CDK CLI does not read `.env` itself); a profile
set in the shell wins. The first deploy to an account needs `npm run bootstrap -w infra` once.

### 1. Cognito first

```bash
npm run deploy:auth
```

This writes the pool and client ids to `infra/cdk-outputs.json`. Then create the first Super Admin
(Cognito emails them a temporary password):

```bash
npm run auth:create-user -- --email you@company.in --name "Your Name"
```

To try real sign-in locally, put the ids in `.env` and restart `npm run dev`:

```
AUTH_MODE=cognito
USER_POOL_ID=ap-south-1_xxxx
USER_POOL_CLIENT_ID=xxxx
VITE_AUTH_MODE=cognito
VITE_COGNITO_USER_POOL_ID=ap-south-1_xxxx
VITE_COGNITO_CLIENT_ID=xxxx
VITE_COGNITO_DOMAIN=vehrms-dev-<account>.auth.ap-south-1.amazoncognito.com
```

Cognito only sends people back to addresses listed in `infra/cdk.json` → `webUrls`
(`http://localhost:5173` and `:5183` by default). After the first full deploy, add the Cloudflare
URL there and run `npm run deploy:auth` again.

The local API then checks the Cognito ID token itself (as API Gateway does in AWS) and manages
users in the real pool, so your AWS credentials need Cognito admin rights.

### 2. Everything else

```bash
npm run deploy
```

Deploys both AWS stacks (Cognito, API, data). The web app is no longer deployed from here: it is
hosted on Cloudflare and reads the Cognito ids from a `/config.json` served with the site (values are
in the stack outputs). For prod, pass the site's origin: `-c webOrigins=https://hrms.example.com`.

### 3. Web app on Cloudflare

After the AWS stacks are deployed (so `infra/cdk-outputs.json` exists):

```bash
npx wrangler login        # once
npm run deploy:web        # dev  → Worker "vehrms-dev"
npm run deploy:web:prod   # prod → Worker "vehrms-prod" (needs infra/cdk-outputs-prod.json)
npm run dev:web           # try the build locally on :8787 (also forwards /api to the stage's API)
```

This builds the SPA, writes `frontend/dist/config.json` from the stack outputs, and deploys. Then add
the resulting URL (`https://vehrms-dev.<account>.workers.dev` or your custom domain) to `webUrls` in
`infra/cdk.json` and run `npm run deploy:auth`, and re-deploy the main stack with
`-c webOrigins=<that URL>` so the documents bucket accepts uploads from it.

Cognito's built-in email sender allows about 50 emails a day. Before go-live, verify a sender
domain in SES and switch the pool to it (see the comment in `infra/lib/auth-stack.ts`).
