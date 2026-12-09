import type { ReactNode } from 'react';
import type { Permission } from '@hrms/shared';
import { Alert } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { useAuth } from '../auth/useAuth.ts';

/** UI gate only – the API enforces the same permission (plan.md 1.1a). */
export function RequirePermission({ permission, children }: { permission?: Permission | Permission[]; children: ReactNode }) {
  const { can } = useAuth();
  if (permission && !(Array.isArray(permission) ? permission.some(can) : can(permission))) {
    return (
      <Alert color="red" icon={<IconLock />} title="No access" maw={560}>
        Your role does not include this screen. Ask the Super Admin if you need access.
      </Alert>
    );
  }
  return <>{children}</>;
}
