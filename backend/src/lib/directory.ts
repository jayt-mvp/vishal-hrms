import type { HrmsUser, Role, UserInput } from '@hrms/shared';
import { config } from './config.ts';
import { CognitoDirectory } from './directory.cognito.ts';
import { LocalDirectory } from './directory.local.ts';

export type UserPatch = Partial<Pick<UserInput, 'email' | 'name' | 'phone' | 'roles' | 'sites'>>;
export type ResetOutcome = 'invite_resent' | 'reset_code_sent';

/**
 * Where HRMS logins live. In AWS (and AUTH_MODE=cognito locally) this is the Cognito
 * user pool: role = group, sites = custom:sites. With AUTH_MODE=dev it is a small
 * DynamoDB-backed stand-in so the Users screen and sign-in behave the same offline.
 */
export interface UserDirectory {
  list(): Promise<HrmsUser[]>;
  get(sub: string): Promise<HrmsUser | null>;
  /** Sends the invitation email (temporary password). Throws 409 if the email is taken. */
  create(input: UserInput): Promise<HrmsUser>;
  /** An email change applies at once (admin vouches for it) and throws 409 if another login has it. */
  update(sub: string, patch: UserPatch): Promise<HrmsUser>;
  setEnabled(sub: string, enabled: boolean): Promise<void>;
  /** Never signed in yet → re-sends the invitation; otherwise emails a reset code. */
  resetPassword(sub: string): Promise<ResetOutcome>;
  /** Revokes refresh tokens so the user has to sign in again. */
  signOutEverywhere(sub: string): Promise<void>;
}

let current: UserDirectory | null = null;

export function directory(): UserDirectory {
  current ??= config.authMode === 'cognito' ? new CognitoDirectory(config.userPoolId) : new LocalDirectory();
  return current;
}

/** Tests swap in an in-memory directory. */
export function setDirectory(d: UserDirectory | null) {
  current = d;
}

export const sameRoles = (a: readonly Role[], b: readonly Role[]) => a.length === b.length && a.every((r) => b.includes(r));
