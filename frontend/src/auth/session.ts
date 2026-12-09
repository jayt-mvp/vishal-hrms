import { Amplify } from 'aws-amplify';
import { fetchAuthSession } from 'aws-amplify/auth';

/** Production builds always use Cognito; dev-server builds follow VITE_AUTH_MODE. */
export const AUTH_MODE: 'dev' | 'cognito' =
  import.meta.env.PROD || import.meta.env.VITE_AUTH_MODE === 'cognito' ? 'cognito' : 'dev';

export const APP_NAME = 'VE HRMS';

// ----- where to go after sign-in (?next=…) -----
const NEXT_KEY = 'hrms.next';
export function safeNext(v: string | null | undefined): string {
  return v && v.startsWith('/') && !v.startsWith('//') && !['/login', '/logout', '/signed-out'].includes(v) ? v : '/';
}
export function rememberNext(next: string) {
  try {
    sessionStorage.setItem(NEXT_KEY, safeNext(next));
  } catch {
    /* ignore */
  }
}
export function recallNext(): string {
  try {
    return safeNext(sessionStorage.getItem(NEXT_KEY));
  } catch {
    return '/';
  }
}

/**
 * Sign-in happens on the app's own /login page: Amplify sends the email and password to
 * Cognito (SRP, so the password itself never leaves the browser) and keeps the tokens.
 * Cognito ids are only known after `cdk deploy`, so the deployed site reads them from
 * /config.json (written by infra); locally they come from VITE_COGNITO_* in .env.
 */
/** Runtime ids from /config.json or .env – the Storage page needs the identity pool and bucket. */
export interface StorageConfig {
  region: string;
  userPoolId: string;
  identityPoolId: string;
  docsBucket: string;
}
let storageCfg: StorageConfig | null = null;
export const storageConfig = (): StorageConfig | null => storageCfg;

export async function initAuth(): Promise<void> {
  if (AUTH_MODE !== 'cognito') return;
  let cfg: { userPoolId?: string; userPoolClientId?: string; region?: string; identityPoolId?: string; docsBucket?: string } = {};
  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (res.ok && res.headers.get('content-type')?.includes('json')) cfg = await res.json();
  } catch {
    /* fall back to build-time values */
  }
  const userPoolId = cfg.userPoolId || import.meta.env.VITE_COGNITO_USER_POOL_ID || '';
  const userPoolClientId = cfg.userPoolClientId || import.meta.env.VITE_COGNITO_CLIENT_ID || '';
  if (!userPoolId || !userPoolClientId) {
    console.error('[auth] Cognito is not configured: set VITE_COGNITO_USER_POOL_ID and VITE_COGNITO_CLIENT_ID');
  }
  // the identity pool is NOT given to Amplify: only Super Admin gets AWS keys, and asking for them
  // with every API call would fail for everyone else – the Storage page asks for them itself
  Amplify.configure({ Auth: { Cognito: { userPoolId, userPoolClientId } } });
  const identityPoolId = cfg.identityPoolId || import.meta.env.VITE_COGNITO_IDENTITY_POOL_ID || '';
  const docsBucket = cfg.docsBucket || import.meta.env.VITE_DOCS_BUCKET || '';
  const region = cfg.region || import.meta.env.VITE_AWS_REGION || userPoolId.split('_')[0] || 'ap-south-1';
  storageCfg = identityPoolId && docsBucket ? { region, userPoolId, identityPoolId, docsBucket } : null;
}

// A message to show on the sign-in screen after a redirect (e.g. "your access was changed")
const NOTICE_KEY = 'hrms.notice';
export function setPendingNotice(msg: string) {
  try {
    sessionStorage.setItem(NOTICE_KEY, msg);
  } catch {
    /* ignore */
  }
}
export function takePendingNotice(): string | null {
  try {
    const m = sessionStorage.getItem(NOTICE_KEY);
    sessionStorage.removeItem(NOTICE_KEY);
    return m;
  } catch {
    return null;
  }
}

// ----- dev mode: the chosen login's id, sent as x-dev-user; the API looks up its role -----
const DEV_KEY = 'hrms.devSub';

export function getDevSub(): string | null {
  try {
    return sessionStorage.getItem(DEV_KEY);
  } catch {
    return null;
  }
}
export function setDevSub(sub: string | null) {
  try {
    if (sub) sessionStorage.setItem(DEV_KEY, sub);
    else sessionStorage.removeItem(DEV_KEY);
  } catch {
    /* storage blocked – sign-in lasts until reload */
  }
}

/** Headers that identify the caller to the API. Cognito: the ID token (carries groups + custom:sites). */
export async function authHeaders(): Promise<Record<string, string>> {
  if (AUTH_MODE === 'dev') {
    const sub = getDevSub();
    return sub ? { 'x-dev-user': sub } : {};
  }
  try {
    const s = await fetchAuthSession(); // refreshes the ID token when it is near expiry
    const t = s.tokens?.idToken?.toString();
    return t ? { Authorization: t } : {};
  } catch {
    return {};
  }
}
