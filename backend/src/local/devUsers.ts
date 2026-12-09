import type { UserInput } from '@hrms/shared';

/**
 * Seeded into the users table by `npm run db:init` (AUTH_MODE=dev) when it has no logins:
 * the same single Super Admin as the Cognito pool. Add everyone else on the Users screen.
 * Locally every login signs in with LOCAL_DEV_PASSWORD.
 */
export const DEV_USERS: (UserInput & { sub: string })[] = [
  { sub: 'local-super-admin', name: 'Super Admin', email: 'mvp.itgroup+admin@gmail.com', phone: '', roles: ['SUPER_ADMIN'], sites: [] },
];
