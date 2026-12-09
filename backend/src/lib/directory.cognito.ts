import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  AdminResetUserPasswordCommand,
  AdminUpdateUserAttributesCommand,
  AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  ListUsersInGroupCommand,
  type AttributeType,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import { ROLES, fromE164, toE164, toRoles, type HrmsUser, type Role, type UserInput, type UserStatus } from '@hrms/shared';
import { config } from './config.ts';
import { HttpError, badRequest, conflict, notFound } from './http.ts';
import type { ResetOutcome, UserDirectory, UserPatch } from './directory.ts';

const SITES_ATTR = 'custom:sites';

const attr = (attrs: AttributeType[] | undefined, name: string) => attrs?.find((a) => a.Name === name)?.Value ?? '';
const splitSites = (v: string) => v.split(',').map((s) => s.trim()).filter(Boolean);

function status(s: string | undefined): UserStatus {
  return s === 'CONFIRMED' || s === 'FORCE_CHANGE_PASSWORD' || s === 'RESET_REQUIRED' ? s : 'UNKNOWN';
}

function toUser(u: { Username?: string; Attributes?: AttributeType[]; UserAttributes?: AttributeType[]; Enabled?: boolean; UserStatus?: string; UserCreateDate?: Date; UserLastModifiedDate?: Date }, roles: Role[]): HrmsUser {
  const attrs = u.Attributes ?? u.UserAttributes;
  return {
    sub: attr(attrs, 'sub') || u.Username || '',
    email: attr(attrs, 'email'),
    name: attr(attrs, 'name'),
    phone: fromE164(attr(attrs, 'phone_number')),
    roles,
    sites: splitSites(attr(attrs, SITES_ATTR)),
    enabled: u.Enabled !== false,
    emailVerified: attr(attrs, 'email_verified') === 'true',
    status: status(u.UserStatus),
    createdAt: u.UserCreateDate?.toISOString() ?? '',
    updatedAt: u.UserLastModifiedDate?.toISOString() ?? '',
  };
}

/** Cognito errors → API errors the Users screen can show. */
function mapError(e: unknown): never {
  const name = (e as Error)?.name;
  const msg = (e as Error)?.message ?? String(e);
  if (name === 'UsernameExistsException' || name === 'AliasExistsException') throw conflict('A login with this email already exists');
  if (name === 'UserNotFoundException') throw notFound('User');
  if (name === 'InvalidParameterException') throw badRequest(msg);
  if (name === 'TooManyRequestsException') throw new HttpError(429, 'rate_limited', 'Cognito is busy, try again in a moment');
  if (name === 'LimitExceededException') throw new HttpError(429, 'rate_limited', 'Cognito email limit reached for today. Set up SES for more invitations.');
  throw e;
}

export class CognitoDirectory implements UserDirectory {
  private client = new CognitoIdentityProviderClient({ region: config.region });

  constructor(private poolId: string) {
    if (!poolId) throw new Error('USER_POOL_ID is not set (needed for AUTH_MODE=cognito)');
  }

  private async groupsOf(username: string): Promise<Role[]> {
    const out: string[] = [];
    let token: string | undefined;
    do {
      const r = await this.client.send(new AdminListGroupsForUserCommand({ UserPoolId: this.poolId, Username: username, NextToken: token }));
      out.push(...(r.Groups ?? []).map((g) => g.GroupName ?? ''));
      token = r.NextToken;
    } while (token);
    return toRoles(out);
  }

  async list(): Promise<HrmsUser[]> {
    // Group membership comes from one listing per role (5 calls) instead of one call per user.
    const rolesBySub = new Map<string, Role[]>();
    await Promise.all(
      ROLES.map(async (role) => {
        let token: string | undefined;
        do {
          const r = await this.client.send(new ListUsersInGroupCommand({ UserPoolId: this.poolId, GroupName: role, NextToken: token, Limit: 60 }));
          for (const u of r.Users ?? []) {
            const sub = attr(u.Attributes, 'sub') || u.Username!;
            rolesBySub.set(sub, [...(rolesBySub.get(sub) ?? []), role]);
          }
          token = r.NextToken;
        } while (token);
      }),
    );
    const users: UserType[] = [];
    let token: string | undefined;
    do {
      const r = await this.client.send(new ListUsersCommand({ UserPoolId: this.poolId, PaginationToken: token, Limit: 60 }));
      users.push(...(r.Users ?? []));
      token = r.PaginationToken;
    } while (token);
    return users.map((u) => {
      const sub = attr(u.Attributes, 'sub') || u.Username!;
      return toUser(u, ROLES.filter((r) => rolesBySub.get(sub)?.includes(r)));
    });
  }

  async get(sub: string): Promise<HrmsUser | null> {
    try {
      const u = await this.client.send(new AdminGetUserCommand({ UserPoolId: this.poolId, Username: sub }));
      return toUser(u, await this.groupsOf(sub));
    } catch (e) {
      if ((e as Error).name === 'UserNotFoundException') return null;
      return mapError(e);
    }
  }

  async create(input: UserInput): Promise<HrmsUser> {
    let username: string | undefined;
    try {
      const r = await this.client.send(
        new AdminCreateUserCommand({
          UserPoolId: this.poolId,
          Username: input.email, // pool signs in by email; Cognito assigns the real username (= sub)
          DesiredDeliveryMediums: ['EMAIL'],
          UserAttributes: [
            { Name: 'email', Value: input.email },
            { Name: 'email_verified', Value: 'true' }, // the admin vouches for the address
            { Name: 'name', Value: input.name },
            { Name: 'phone_number', Value: toE164(input.phone) },
            { Name: SITES_ATTR, Value: input.sites.join(',') },
          ],
        }),
      );
      username = r.User?.Username;
      if (!username) throw new Error('Cognito did not return a username');
      for (const role of input.roles) {
        await this.client.send(new AdminAddUserToGroupCommand({ UserPoolId: this.poolId, Username: username, GroupName: role }));
      }
      return toUser(r.User!, [...input.roles]);
    } catch (e) {
      // Never leave a login without its role: roll back if group assignment failed
      if (username) await this.client.send(new AdminDeleteUserCommand({ UserPoolId: this.poolId, Username: username })).catch(() => undefined);
      return mapError(e);
    }
  }

  async update(sub: string, patch: UserPatch): Promise<HrmsUser> {
    try {
      // The admin vouches for the address, so every save also marks it verified
      // (logins made by hand in the AWS console may lack this, which blocks password resets).
      // email + email_verified in one call: with keepOriginal the new address applies at once
      // (otherwise Cognito would keep the old one until a code is confirmed). AliasExistsException → 409.
      const attrs: AttributeType[] = [{ Name: 'email_verified', Value: 'true' }];
      if (patch.email !== undefined) attrs.push({ Name: 'email', Value: patch.email });
      if (patch.name !== undefined) attrs.push({ Name: 'name', Value: patch.name });
      if (patch.phone) attrs.push({ Name: 'phone_number', Value: toE164(patch.phone) });
      if (patch.sites !== undefined) attrs.push({ Name: SITES_ATTR, Value: patch.sites.join(',') });
      await this.client.send(new AdminUpdateUserAttributesCommand({ UserPoolId: this.poolId, Username: sub, UserAttributes: attrs }));
      if (patch.roles) {
        const now = await this.groupsOf(sub);
        // add first, then remove, so the user never has zero roles mid-way
        for (const r of patch.roles.filter((r) => !now.includes(r))) {
          await this.client.send(new AdminAddUserToGroupCommand({ UserPoolId: this.poolId, Username: sub, GroupName: r }));
        }
        for (const r of now.filter((r) => !patch.roles!.includes(r))) {
          await this.client.send(new AdminRemoveUserFromGroupCommand({ UserPoolId: this.poolId, Username: sub, GroupName: r }));
        }
      }
    } catch (e) {
      mapError(e);
    }
    const u = await this.get(sub);
    if (!u) throw notFound('User');
    return u;
  }

  async setEnabled(sub: string, enabled: boolean): Promise<void> {
    try {
      await this.client.send(enabled ? new AdminEnableUserCommand({ UserPoolId: this.poolId, Username: sub }) : new AdminDisableUserCommand({ UserPoolId: this.poolId, Username: sub }));
    } catch (e) {
      mapError(e);
    }
  }

  async resetPassword(sub: string): Promise<ResetOutcome> {
    const u = await this.get(sub);
    if (!u) throw notFound('User');
    try {
      // Cognito refuses to reset a password without a verified email
      if (!u.emailVerified) {
        await this.client.send(
          new AdminUpdateUserAttributesCommand({ UserPoolId: this.poolId, Username: sub, UserAttributes: [{ Name: 'email_verified', Value: 'true' }] }),
        );
      }
      if (u.status === 'FORCE_CHANGE_PASSWORD') {
        await this.client.send(new AdminCreateUserCommand({ UserPoolId: this.poolId, Username: u.email, MessageAction: 'RESEND', DesiredDeliveryMediums: ['EMAIL'] }));
        return 'invite_resent';
      }
      await this.client.send(new AdminResetUserPasswordCommand({ UserPoolId: this.poolId, Username: sub }));
      return 'reset_code_sent';
    } catch (e) {
      return mapError(e);
    }
  }

  async signOutEverywhere(sub: string): Promise<void> {
    try {
      await this.client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: this.poolId, Username: sub }));
    } catch (e) {
      mapError(e);
    }
  }
}
