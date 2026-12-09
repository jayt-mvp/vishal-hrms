import { Alert, Button, Group, Text } from '@mantine/core';
import { IconAlertTriangle, IconExternalLink } from '@tabler/icons-react';
import { Link } from 'react-router';
import type { EmployeeStatus } from '@hrms/shared';
import { ApiError } from '../lib/api.ts';
import { useAuth } from '../auth/useAuth.ts';
import { StatusBadge } from './StatusBadge.tsx';

/** The record a duplicate Aadhaar / PAN / employee number belongs to (sent with the server's 409). */
export interface ExistingMatch {
  kind: 'AADHAAR' | 'PAN' | 'UIN';
  id: string;
  uin: string;
  name: string;
  siteCode: string;
  status: EmployeeStatus;
  /** the server's full sentence – who, where, and Rejoin when they have left */
  message?: string;
}

const KIND_LABEL: Record<ExistingMatch['kind'], string> = { AADHAAR: 'Aadhaar', PAN: 'PAN', UIN: 'employee number' };

/** The clashing record from an API error, if the error was a duplicate. */
export function existingOf(e: unknown): ExistingMatch | null {
  const m = e instanceof ApiError && e.status === 409 ? (e.details as { existing?: ExistingMatch } | undefined)?.existing : undefined;
  return m ? { ...m, message: (e as Error).message } : null;
}

/**
 * "This person is already registered" with a way to open that record (09 Dec 2026). Opens in a new
 * tab so the form being filled is not lost. Users not assigned to that site see who and where, to ask HO.
 */
export function ExistingMatchAlert({ match, message, onClose }: { match: ExistingMatch; message?: string; onClose?: () => void }) {
  const { me } = useAuth();
  const canOpen = Boolean(me?.allSites || me?.sites.includes(match.siteCode));
  const label = match.uin || (match.name ? `${match.name}'s registration` : 'the existing registration');
  return (
    <Alert color="orange" icon={<IconAlertTriangle />} mb="md" title={`This ${KIND_LABEL[match.kind]} is already registered`} withCloseButton={Boolean(onClose)} onClose={onClose}>
      <Group gap="xs" mb={6}>
        <Text size="sm" fw={600}>{match.name || 'No name yet'}</Text>
        {match.uin && <Text size="sm">· {match.uin}</Text>}
        <Text size="sm">· {match.siteCode}</Text>
        <StatusBadge status={match.status} size="sm" />
      </Group>
      {(message ?? match.message) && <Text size="sm" mb="xs">{message ?? match.message}</Text>}
      {canOpen ? (
        <Button component={Link} to={`/employees/${match.id}`} target="_blank" rel="noopener" size="xs" variant="light" color="orange" leftSection={<IconExternalLink size={14} />}>
          View {label}
        </Button>
      ) : (
        <Text size="xs" c="dimmed">This record is at {match.siteCode}, a site you are not assigned to – ask the HO team about it.</Text>
      )}
    </Alert>
  );
}
