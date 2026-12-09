# HRMS – Employee onboarding with DigiLocker

A web app (it also installs as an app on phones) that lets a new employee share
verified documents from **DigiLocker / MeriPehchaan** using the **Requester (SSO) APIs**.

Flow: employee taps **Continue with DigiLocker** → signs in on DigiLocker → approves
sharing → the app shows their profile, masked Aadhaar and address, and issued documents → the employee
picks documents, enters their employee code and submits to HR.

## Run locally (mock mode, no credentials needed)

```bash
npm install
cp .env.example .env   # DIGILOCKER_MOCK=true by default
npm run dev            # http://localhost:3000
```

Mock mode serves a fake DigiLocker under `/mock/public` with sample data. It runs the
same OAuth + PKCE code path as production.

## Go live with real DigiLocker

1. Register your organisation as a **Requester** on the DigiLocker partner portal
   (via API Setu). Use the client ID and secret you get there.
2. Register your redirect URI exactly: `https://<your-domain>/auth/digilocker/callback`.
3. In `.env`, set `DIGILOCKER_MOCK=false`, `APP_BASE_URL`, `DIGILOCKER_CLIENT_ID`,
   `DIGILOCKER_CLIENT_SECRET`, `SESSION_SECRET` and `NODE_ENV=production`.
4. **Check the endpoint paths against the spec version given with your account.** Public docs
   don't agree (for example, token is `/oauth2/1/token` in some and `/oauth2/2/token` in others).
   Every path can be overridden in `.env`.
5. Serve over HTTPS. Session cookies are `secure` in production.

## What's where

| File | Purpose |
|---|---|
| `src/digilocker.js` | OAuth 2.0 + PKCE client: authorize URL, token exchange, user, issued docs, file/XML fetch, eAadhaar |
| `src/server.js` | Express routes: `/auth/digilocker`, callback, `/api/me`, `/api/documents`, `/api/documents/view`, `/api/eaadhaar`, `POST /api/onboarding` |
| `src/mock.js` | Fake DigiLocker provider for local dev |
| `public/` | Mobile-first UI + web app manifest |

## Data handling

- Tokens stay server-side in the session and are never sent to the browser.
- Only a **masked** Aadhaar (last 4 digits) and the address are saved. The full number and photo are never stored.
- Saved records go to `data/onboarding.json` (a placeholder). Swap in your HRMS database.
- There is no endpoint that lists saved records. Add one only behind HR admin auth.
- The session store is in memory. Use Redis or a database store in production.
