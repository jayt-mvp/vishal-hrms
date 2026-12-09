// DigiLocker / MeriPehchaan Requester client (OAuth 2.0 authorization code + PKCE).
import crypto from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { config } from './config.js';

const dl = config.digilocker;
const url = (path) => `${dl.baseUrl}${path}`;

const b64url = (buf) => buf.toString('base64url');

export function createPkce() {
  const verifier = b64url(crypto.randomBytes(48)); // 64 chars, within RFC 7636 43..128
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export function buildAuthorizeUrl({ state, codeChallenge }) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: dl.clientId,
    redirect_uri: dl.redirectUri,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  for (const [k, v] of new URLSearchParams(dl.extraAuthParams)) params.set(k, v);
  return `${url(dl.paths.authorize)}?${params}`;
}

class DigiLockerError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function check(res, what) {
  if (res.ok) return res;
  const body = await res.text().catch(() => '');
  throw new DigiLockerError(`${what} failed (${res.status})`, res.status, body.slice(0, 500));
}

export async function exchangeCode({ code, codeVerifier }) {
  const res = await fetch(url(dl.paths.token), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: dl.clientId,
      client_secret: dl.clientSecret,
      redirect_uri: dl.redirectUri,
      code_verifier: codeVerifier,
    }),
  });
  await check(res, 'Token exchange');
  const tok = await res.json();
  return {
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    expiresAt: Date.now() + (Number(tok.expires_in) || 3600) * 1000,
    scope: tok.scope,
    // DigiLocker returns basic identity alongside the token
    profile: {
      digilockerId: tok.digilockerid,
      name: tok.name,
      dob: formatDob(tok.dob),
      gender: tok.gender,
      eaadhaarAvailable: tok.eaadhaar === 'Y',
      referenceKey: tok.reference_key,
    },
  };
}

function authHeaders(accessToken, accept = 'application/json') {
  return { Authorization: `Bearer ${accessToken}`, Accept: accept };
}

export async function getUser(accessToken) {
  const res = await check(await fetch(url(dl.paths.user), { headers: authHeaders(accessToken) }), 'User details');
  const u = await res.json();
  return {
    digilockerId: u.digilockerid,
    name: u.name,
    dob: formatDob(u.dob),
    gender: u.gender,
    eaadhaarAvailable: u.eaadhaar === 'Y',
    mobile: u.mobile ? maskTail(String(u.mobile), 4) : undefined,
  };
}

export async function listIssuedDocuments(accessToken) {
  const res = await check(
    await fetch(url(dl.paths.issuedFiles), { headers: authHeaders(accessToken) }),
    'Issued documents',
  );
  const data = await res.json();
  return (data.items || []).map((d) => ({
    uri: d.uri,
    name: d.name,
    description: d.description,
    docType: d.doctype,
    issuer: d.issuer,
    issuerId: d.issuerid,
    date: d.date,
    mime: Array.isArray(d.mime) ? d.mime : [d.mime].filter(Boolean),
  }));
}

/** Returns a fetch Response so the caller can stream it to the browser. */
export async function fetchDocument(accessToken, uri, format = 'pdf') {
  const path = format === 'xml' ? dl.paths.xml : dl.paths.file;
  const res = await fetch(`${url(path)}/${encodeURIComponent(uri)}`, {
    headers: authHeaders(accessToken, format === 'xml' ? 'application/xml' : '*/*'),
  });
  return check(res, 'Fetch document');
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' });

export async function getEAadhaar(accessToken) {
  const res = await check(
    await fetch(url(dl.paths.eaadhaar), { headers: authHeaders(accessToken, 'application/xml') }),
    'eAadhaar',
  );
  const doc = xml.parse(await res.text());
  const kyc = doc?.Certificate?.CertificateData?.KycRes;
  const uid = kyc?.UidData || {};
  const poi = uid.Poi || {};
  const poa = uid.Poa || {};
  const address = ['house', 'street', 'lm', 'loc', 'vtc', 'subdist', 'dist', 'state', 'pc']
    .map((k) => poa[k])
    .filter(Boolean)
    .join(', ');
  return {
    // Never keep the full Aadhaar number. DigiLocker usually returns it masked already.
    maskedAadhaar: maskAadhaar(uid.uid),
    name: poi.name,
    dob: poi.dob,
    gender: poi.gender,
    careOf: poa.co,
    address,
    photo: uid.Pht ? `data:image/jpeg;base64,${uid.Pht}` : undefined,
  };
}

// ---- helpers ----
function formatDob(dob) {
  // DigiLocker sends DDMMYYYY
  if (typeof dob === 'string' && /^\d{8}$/.test(dob)) return `${dob.slice(0, 2)}-${dob.slice(2, 4)}-${dob.slice(4)}`;
  return dob;
}
function maskTail(s, keep) {
  return s.length <= keep ? s : 'X'.repeat(s.length - keep) + s.slice(-keep);
}
function maskAadhaar(uid) {
  if (!uid) return undefined;
  const digits = String(uid).replace(/\D/g, '');
  const last4 = digits.slice(-4) || String(uid).slice(-4);
  return `XXXX XXXX ${last4}`;
}

export { DigiLockerError };
