import { createAsyncThunk, createSlice, isAnyOf, type PayloadAction } from '@reduxjs/toolkit';
import {
  confirmResetPassword,
  confirmSignIn,
  getCurrentUser,
  resetPassword,
  signIn,
  signOut as amplifySignOut,
  type SignInOutput,
} from 'aws-amplify/auth';
import type { Permission, Role } from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { queryClient } from '../lib/queryClient.ts';
import { APP_NAME, AUTH_MODE, getDevSub, setDevSub, takePendingNotice } from './session.ts';

export interface Me {
  sub: string;
  email: string;
  name: string;
  roles: Role[];
  permissions: Permission[];
  sites: string[];
  allSites: boolean;
}

/** Steps of the sign-in card on /login (Cognito decides which comes next). */
export type SignInStep = 'password' | 'newPassword' | 'totp' | 'totpSetup';
/** Steps of /forgot-password. */
export type ResetStep = 'request' | 'confirm';

/**
 * Session state (Redux). The forms live on the app's own routes; Amplify talks to Cognito.
 * Server data (users, audit, employees) stays in TanStack Query.
 */
export interface AuthState {
  status: 'booting' | 'signedOut' | 'signedIn';
  me: Me | null;
  step: SignInStep;
  resetStep: ResetStep;
  /** Email used in the current sign-in / reset flow. */
  username: string;
  /** otpauth:// link while the user sets up an authenticator app during sign-in. */
  totpUri: string | null;
  /** Masked email the reset code went to. */
  codeDestination: string | null;
  busy: boolean;
  error: string | null;
  notice: string | null;
}

const initialState: AuthState = {
  status: 'booting',
  me: null,
  step: 'password',
  resetStep: 'request',
  username: '',
  totpUri: null,
  codeDestination: null,
  busy: false,
  error: null,
  notice: takePendingNotice(),
};

/** What a flow step resolves to: signed in, or the next screen to show. */
interface FlowResult {
  me?: Me;
  step?: SignInStep;
  resetStep?: ResetStep;
  totpUri?: string;
  codeDestination?: string | null;
  notice?: string;
}

const norm = (email: string) => email.trim().toLowerCase();

/** Cognito's wording for the cases staff actually hit, in plain words. */
function friendly(e: unknown): Error {
  const name = (e as Error)?.name ?? '';
  const msg = (e as Error)?.message ?? String(e);
  if (/no registered\/verified email/i.test(msg)) {
    return new Error('A reset code can\'t be sent because this login\'s email isn\'t verified. Ask the Super Admin to use “Reset password” for you on the Users screen.');
  }
  if (/cannot be reset in the current state/i.test(msg)) {
    return new Error('You haven\'t signed in for the first time yet. Use the temporary password from your invitation email, or ask the Super Admin to resend the invitation.');
  }
  if (name === 'LimitExceededException') return new Error('Too many attempts. Please wait a few minutes and try again.');
  if (name === 'CodeMismatchException') return new Error('That code is not right. Check the latest email and try again.');
  if (name === 'ExpiredCodeException') return new Error('That code has expired. Use “Send a new code”.');
  if (name === 'UserNotConfirmedException' || /temporary password has expired/i.test(msg)) {
    return new Error('Your invitation has expired. Ask the Super Admin to resend it from the Users screen.');
  }
  return e instanceof Error ? e : new Error(msg);
}

/** Runs a Cognito call and turns its errors into the messages above. */
async function cognito<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw friendly(e);
  }
}

async function endSession() {
  setDevSub(null);
  queryClient.clear();
  if (AUTH_MODE === 'cognito') await amplifySignOut().catch(() => undefined);
}

/** Signed in – now ask the API who we are (role, sites, permissions). */
async function loadMe(): Promise<Me> {
  try {
    return await api<Me>('/me');
  } catch (e) {
    // e.g. 403 "no HRMS role assigned": don't leave a half-signed-in session behind
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) await endSession();
    throw e;
  }
}

async function nextFromCognito(out: SignInOutput, username: string): Promise<FlowResult> {
  const step = out.nextStep;
  switch (step.signInStep) {
    case 'DONE':
      return { me: await loadMe() };
    case 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED':
      return { step: 'newPassword', notice: 'First sign-in: please choose your own password.' };
    case 'CONFIRM_SIGN_IN_WITH_TOTP_CODE':
      return { step: 'totp' };
    case 'CONTINUE_SIGN_IN_WITH_TOTP_SETUP':
      return { step: 'totpSetup', totpUri: step.totpSetupDetails.getSetupUri(APP_NAME, username).toString() };
    case 'RESET_PASSWORD': {
      // An administrator reset the password: Cognito wants a code from email first
      const r = await cognito(() => resetPassword({ username }));
      return {
        step: 'password',
        resetStep: 'confirm',
        codeDestination: r.nextStep.codeDeliveryDetails?.destination ?? null,
        notice: 'Your password was reset by an administrator. Enter the code we emailed you and choose a new password.',
      };
    }
    default:
      throw new Error(`This sign-in step is not supported (${step.signInStep}). Contact the Super Admin.`);
  }
}

// ---------------- thunks ----------------

export const bootstrap = createAsyncThunk('auth/bootstrap', async (): Promise<Me | null> => {
  if (AUTH_MODE === 'dev') return getDevSub() ? loadMe() : null;
  try {
    await getCurrentUser();
  } catch {
    return null; // no Cognito session in this browser
  }
  try {
    return await loadMe();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
});

export const refreshMe = createAsyncThunk('auth/refreshMe', () => loadMe());

/** /login with Cognito: email + password, then whatever Cognito asks next. */
export const signInWithPassword = createAsyncThunk('auth/signInWithPassword', async (a: { email: string; password: string }) => {
  const username = norm(a.email);
  await amplifySignOut().catch(() => undefined); // clear any stale half-finished session
  return nextFromCognito(await cognito(() => signIn({ username, password: a.password })), username);
});

/** New password, authenticator code, or authenticator setup code. */
export const answerChallenge = createAsyncThunk('auth/answerChallenge', async (answer: string, { getState }) => {
  const { auth } = getState() as { auth: AuthState };
  return nextFromCognito(await cognito(() => confirmSignIn({ challengeResponse: answer.trim() })), auth.username);
});

/** /login locally (AUTH_MODE=dev): the local server checks email + password. */
export const signInDev = createAsyncThunk('auth/signInDev', async (a: { email: string; password: string }): Promise<FlowResult> => {
  const r = await fetch('/local/dev-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: norm(a.email), password: a.password }),
  });
  const body = (await r.json().catch(() => ({}))) as { sub?: string; message?: string };
  if (!r.ok || !body.sub) throw new Error(body.message || 'Sign-in failed');
  setDevSub(body.sub);
  queryClient.clear();
  return { me: await loadMe() };
});

/** /forgot-password step 1: Cognito emails a code. */
export const startPasswordReset = createAsyncThunk('auth/startPasswordReset', async (email: string): Promise<FlowResult> => {
  const r = await cognito(() => resetPassword({ username: norm(email) }));
  return { resetStep: 'confirm', codeDestination: r.nextStep.codeDeliveryDetails?.destination ?? null };
});

/** /forgot-password step 2: code + new password. */
export const finishPasswordReset = createAsyncThunk(
  'auth/finishPasswordReset',
  async (a: { code: string; newPassword: string }, { getState }): Promise<FlowResult> => {
    const { auth } = getState() as { auth: AuthState };
    await cognito(() => confirmResetPassword({ username: auth.username, confirmationCode: a.code.trim(), newPassword: a.newPassword }));
    return { step: 'password', resetStep: 'request', notice: 'Password changed. Sign in with your new password.' };
  },
);

export const signOut = createAsyncThunk('auth/signOut', endSession);

/** The API refused our token (disabled, role changed): sign out and say why on /login. */
export const sessionEnded = createAsyncThunk('auth/sessionEnded', async (why: string) => {
  await endSession();
  return why;
});

const flowThunks = [signInWithPassword, answerChallenge, signInDev, startPasswordReset, finishPasswordReset] as const;

const slice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    /** Back to the email + password card (from a challenge or the reset flow). */
    restartSignIn(s) {
      s.step = 'password';
      s.resetStep = 'request';
      s.totpUri = null;
      s.error = null;
      s.notice = null;
    },
    clearMessages(s) {
      s.error = null;
      s.notice = null;
    },
    setResetStep(s, a: PayloadAction<ResetStep>) {
      s.resetStep = a.payload;
      s.error = null;
    },
  },
  extraReducers: (b) => {
    b.addCase(bootstrap.fulfilled, (s, a) => {
      s.me = a.payload;
      s.status = a.payload ? 'signedIn' : 'signedOut';
    })
      .addCase(bootstrap.rejected, (s, a) => {
        s.status = 'signedOut';
        s.error = a.error.message ?? 'Could not reach the server';
      })
      .addCase(refreshMe.fulfilled, (s, a) => {
        s.me = a.payload;
      })
      .addCase(signInWithPassword.pending, (s, a) => {
        s.username = norm(a.meta.arg.email);
      })
      .addCase(startPasswordReset.pending, (s, a) => {
        s.username = norm(a.meta.arg);
      })
      .addCase(signOut.fulfilled, () => ({ ...initialState, notice: null, status: 'signedOut' as const }))
      .addCase(sessionEnded.fulfilled, (_s, a) => ({ ...initialState, status: 'signedOut' as const, notice: a.payload }))
      .addMatcher(isAnyOf(...flowThunks.map((t) => t.pending)), (s) => {
        s.busy = true;
        s.error = null;
        s.notice = null;
      })
      .addMatcher(isAnyOf(...flowThunks.map((t) => t.rejected)), (s, a) => {
        s.busy = false;
        s.error = a.error.message ?? 'Something went wrong';
      })
      .addMatcher(isAnyOf(...flowThunks.map((t) => t.fulfilled)), (s, a) => {
        const r = a.payload as FlowResult;
        // Immer: either return a fresh state or change the draft, never both
        if (r.me) return { ...initialState, notice: null, status: 'signedIn' as const, me: r.me };
        s.busy = false;
        if (r.step) s.step = r.step;
        if (r.resetStep) s.resetStep = r.resetStep;
        if (r.totpUri !== undefined) s.totpUri = r.totpUri;
        if (r.codeDestination !== undefined) s.codeDestination = r.codeDestination;
        s.notice = r.notice ?? null;
      });
  },
});

export const { restartSignIn, clearMessages, setResetStep } = slice.actions;
export const authReducer = slice.reducer;
