import { useEffect, useState } from 'react';
import { ActionIcon, Group, Loader, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconEye, IconEyeOff } from '@tabler/icons-react';
import { api } from '../lib/api.ts';
import { useAuth } from '../auth/useAuth.ts';

export type PiiField = 'aadhaar' | 'bankAccount' | 'nomineeAadhaar';

/** A full number is hidden again after this long. */
const SHOW_FOR_MS = 2 * 60 * 1000;

const LABEL: Record<PiiField, string> = { aadhaar: 'Aadhaar number', bankAccount: 'account number', nomineeAadhaar: "nominee's Aadhaar number" };
const spacedAadhaar = (a: string) => a.replace(/(\d{4})(?=\d)/g, '$1 ');

/**
 * One full number on demand (permission pii.reveal: Super Admin, HO Team, HO HR / Admin, Site HR
 * for their own sites). Each number has its own eye: the API is asked for that number only and
 * writes an audit entry; nothing is cached, and it hides again after two minutes or by hand.
 */
function usePiiField(employeeId: string, field: PiiField) {
  const [full, setFull] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => setFull(null), [employeeId]);
  useEffect(() => {
    if (!full) return;
    const t = setTimeout(() => setFull(null), SHOW_FOR_MS);
    return () => clearTimeout(t);
  }, [full]);

  async function toggle() {
    if (full) return setFull(null);
    setLoading(true);
    try {
      const r = await api<Partial<Record<PiiField, string>>>(`/employees/${employeeId}/pii`, { query: { field } });
      setFull(r[field] || null);
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }
  return { full, loading, toggle };
}

/** A masked number with its own eye button that shows / hides the full one. */
export function PiiValue({ employeeId, field, masked }: { employeeId: string; field: PiiField; masked: string }) {
  const { can } = useAuth();
  const r = usePiiField(employeeId, field);
  if (!masked) return <Text size="sm">—</Text>;
  const shown = r.full ? (field !== 'bankAccount' ? spacedAadhaar(r.full) : r.full) : masked;
  return (
    <Group gap={6} wrap="nowrap">
      <Text size="sm" ff={r.full ? 'monospace' : undefined}>{shown}</Text>
      {can('pii.reveal') && (
        <Tooltip label={r.full ? 'Hide' : `Show full ${LABEL[field]} (recorded in the audit trail)`}>
          <ActionIcon size="sm" variant="subtle" color="gray" onClick={() => void r.toggle()} aria-label={r.full ? `Hide full ${LABEL[field]}` : `Show full ${LABEL[field]}`}>
            {r.loading ? <Loader size={12} /> : r.full ? <IconEyeOff size={15} /> : <IconEye size={15} />}
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}
