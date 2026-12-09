# DigiLocker (MeriPehchaan) – Aadhaar & PAN verification

Source: *Requester – Meri Pehchaan API Specification v2.4 (Sep 2026)*,
https://www.digilocker.gov.in/assets/img/partnerImgs/Requester-MeriPehchaan-APISpecificationv2.4.pdf

Fits into: plan.md §2.3a (Level 2 check for Aadhaar) and Phase 3B step 2.

---

## 1. The key constraint: the employee has to sign in

The Requester API has **no endpoint that takes an Aadhaar or PAN number and says "valid / not valid"**.
Every call that returns a person's data needs an **OAuth access token for that person**.
The only way to get the token is for the person to open the DigiLocker page, sign in
(Aadhaar OTP / mobile OTP) and approve the consent screen.

- The meta APIs (issuers, doctypes, search parameters, statistics) work with only the client secret, but they return no personal data.
- v2.4 **removed the Verify Account API**. Even before that, it only checked whether a DigiLocker account existed.

So the flow "admin uploads Aadhaar/PAN images → OCR the numbers → check them against DigiLocker"
**cannot be done by the admin alone**. It works like this instead:

1. Site HR uploads the images. OCR reads the numbers. This step is unchanged (Textract / Secure QR, Phase 3B step 1).
2. The admin panel creates a **DigiLocker consent link** for that employee (sent by SMS/WhatsApp, or shown as a QR on the Site HR's screen).
3. The employee opens it on their phone, signs in to DigiLocker and approves sharing **Aadhaar + PAN**.
4. Our backend receives the callback and fetches the data from DigiLocker. Issuers sign this data (UIDAI for e-Aadhaar, the Income Tax Dept for PAN).
5. The backend compares **DigiLocker value ↔ OCR value ↔ value typed by Site HR**. Each field gets Match / Partial / Mismatch, using the matching engine that already exists. The method is recorded as `DIGILOCKER`.

To verify PAN **without** employee involvement, you need a paid PAN-verification API: Protean/NSDL, or an
aggregator (plan.md open item 8). Aadhaar cannot be verified by number alone anywhere without the holder's consent. The built-in
no-consent option is the UIDAI Secure QR signature check.

---

## 2. What DigiLocker gives back

| Need | How | Data returned |
|---|---|---|
| **PAN number** (quickest) | Authorize with `scope=openid` and `acr=pan`. Token endpoint `/oauth2/2/token` returns an `id_token` (JWT) | claims `pan_number`, `given_name`, `birthdate` (DD/MM/YYYY), `masked_aadhaar` (`xxxxxxx1234`), `phone_number` |
| **PAN card (full record)** | `GET /oauth2/2/files/issued` → find `doctype = "PANCR"` (URI like `in.gov.pan-PANCR-ABCDE1234F`) → `GET /oauth2/1/xml/{uri}` | PAN XML: number, name, DOB, father's name. The XML layout is in DigiLocker's "XML Certificate Formats" doc, not in this spec |
| PAN not in the employee's locker yet | `POST /oauth2/1/pull/pulldocument` with `orgid` (Income Tax), `doctype=PANCR`, `consent=Y` + search params from `/pull/parameters` | `{ uri }` → then fetch as above |
| **Aadhaar** | `GET /oauth2/3/xml/eaadhaar` (needs `eaadhaar = "Y"` in the token response) | UIDAI-signed XML: masked UID, name, DOB, gender, care-of, address, photo |
| Basic identity | Token response (`/oauth2/1/token`) or `GET /oauth2/1/user` | `digilockerid`, `name`, `dob` (DDMMYYYY), `gender` (M/F/T), `mobile`, `eaadhaar` Y/N |

**Aadhaar is masked.** Expect only the **last 4 digits** (`masked_aadhaar` / masked UID). Match
on last 4 + name + DOB + gender (+ photo for a visual check by HO Team), not on all 12 digits.
This also fits our rule of not storing the full Aadhaar number.

---

## 3. API sequence (server-side web app, OAuth 2.0 + PKCE)

All URLs below use base `https://digilocker.meripehchaan.gov.in/public`. The spec lists **production
URLs only**, so ask DigiLocker for sandbox/UAT credentials during partner onboarding. Until then, use the legacy mock mode.

### 3.1 Authorize (browser redirect – not an API call)

`GET /oauth2/1/authorize`

| Param | Value |
|---|---|
| `response_type` | `code` |
| `client_id` | from Partner Portal |
| `redirect_uri` | must exactly match the registered one |
| `state` | random, single-use, stored server-side with employeeId + code_verifier (TTL ~15 min) |
| `code_challenge` | `base64url_nopad(sha256(code_verifier))`, verifier 43–128 chars |
| `code_challenge_method` | `S256` |
| `purpose` | **required in v2.4** – only letters/digits/spaces/underscore, e.g. `Employee KYC verification` |
| `service_name` | **required in v2.4** – same charset, e.g. `VE HRMS Onboarding` |
| `scope` | `openid` (to get `id_token`) |
| `acr` | `pan` (puts verified `pan_number` in the `id_token`) |
| `req_doctype` | `PANCR` (consent screen shows only PAN; must be approved for our client id) |
| `prompt` / `login_hint` | optional: `login_mobile` + employee mobile, to pre-fill the login |
| `consent_valid_till` | optional: short expiry, we only need a single read |

Callback → `redirect_uri?code=…&state=…`, or `?error=…&error_description=…&state=…` if the employee declines.

### 3.2 Token

`POST /oauth2/2/token` (OpenID variant, returns `id_token`) or `/oauth2/1/token` (returns profile fields + `refresh_token`)
`Content-Type: application/x-www-form-urlencoded`
`code, grant_type=authorization_code, client_id, client_secret, redirect_uri, code_verifier`
→ `access_token` (valid 3600 s), `scope`, `id_token`, `consent_valid_till`.

Verify the `id_token` JWT signature (RS256, `kid` in header) before trusting its claims.

### 3.3 Fetch

- `GET /oauth2/3/xml/eaadhaar` – `Authorization: Bearer <token>`
- `GET /oauth2/2/files/issued` → pick `PANCR` → `GET /oauth2/1/xml/{uri}`
- **Check the `hmac` response header** on every file/XML download: `base64(HMAC-SHA256(body, client_secret))`. Reject on mismatch.

### 3.4 Clean up

`POST /oauth2/1/revoke` (Basic auth `client_id:client_secret`, `token=<access_token>`) right after the
fetch. We need a single read, so we don't keep the token or the refresh token.

### 3.5 Errors to handle

| Code | Meaning | What we show |
|---|---|---|
| `aadhaar_not_linked` / `aadhaar_not_available` (404) | e-Aadhaar not in the locker | "Ask the employee to link Aadhaar in DigiLocker" → fall back to QR/OCR + manual |
| `insufficient_scope` (403) | Employee unticked PAN on the consent screen | "PAN not shared – resend link" |
| `record_not_found` (404) on pull | PAN details don't match ITD | Mismatch, manual review |
| `pull_response_pending` (400) | Issuer is checking manually | Status "Pending at issuer" |
| `invalid_token` (401) | Token expired | Resend link |
| `error=access_denied` on callback | Employee declined | Status "Consent declined" |

---

## 4. How it maps onto this repo

```
Site HR (admin panel)                Backend (API Lambda)                     DigiLocker
──────────────────────               ─────────────────────                    ──────────
Upload Aadhaar/PAN images ─────────► doc-verify: OCR / Secure QR → store fields
Click "Verify via DigiLocker" ─────► POST /employees/{id}/digilocker/link
                                       create state + PKCE, save in DynamoDB (TTL)
                                       return short link / QR, optionally SMS
Employee opens link on phone ──────────────────────────────────────────────► /oauth2/1/authorize
                                                                               sign in + consent
                                     GET /digilocker/callback  ◄──────────────  ?code&state
                                       (public route, no Cognito)
                                       check state, token exchange ───────────► /oauth2/2/token
                                       fetch e-Aadhaar + PAN XML ─────────────► /oauth2/3/xml/eaadhaar, /oauth2/1/xml/{uri}
                                       check hmac, verify id_token
                                       compare vs OCR + entered values
                                       save masked result + audit, revoke ────► /oauth2/1/revoke
HO Team approval screen ◄──────────  per-field result, method = DIGILOCKER
```

Implementation notes:

- **Reuse** `legacy/digilocker-onboarding/src/digilocker.js`: PKCE, token exchange, issued list, e-Aadhaar parse and mock mode are already there. Changes needed:
  - `buildAuthorizeUrl` does not send **`purpose`** and **`service_name`**, which v2.4 makes **required**. Add them, plus `scope=openid`, `acr=pan` and `req_doctype=PANCR`.
  - No `hmac` header check on downloads, and no `id_token` handling. Add both.
  - Add `revoke`.
- New DynamoDB item `DLSTATE#<state>` → `{ employeeId, codeVerifier, createdBy, expiresAt }` with TTL. Delete it on use so each link works only once.
- The callback route has to be **public** in API Gateway (the employee has no Cognito login). Protect it with the single-use `state` only.
- Store `client_secret` in Secrets Manager / SSM (KMS-encrypted). Never send it to the frontend.
- Stored result: last-4 Aadhaar, PAN (encrypted, like the existing PII fields), name, DOB, gender, match results, `digilockerid` (optional, for audit), timestamps. Don't store the raw XML or the photo, per the §2.3a privacy rule. Show the photo to HO Team only on that request, if at all.
- Consent: show our own consent text before redirecting. Record who sent the link and when the employee consented (`consent_valid_till`, `purpose` come back in the token response).

---

## 5. Before any code: partner onboarding (takes the longest)

1. Register as a **Requester** on the DigiLocker Partner Portal (organisation KYC, authorised signatory).
2. Get `client_id` / `client_secret`. Register the exact `redirect_uri`, e.g. `https://<cloudfront-domain>/api/digilocker/callback`.
3. Ask for these scopes/doctypes to be approved: **e-Aadhaar XML**, **PANCR (Income Tax Dept)**, `openid` with `acr=pan`.
4. Ask for **sandbox/UAT** access. The spec documents production only.
5. Get the PAN `PANCR` XML format from DigiLocker's *XML Certificate Formats* doc to write the parser.
