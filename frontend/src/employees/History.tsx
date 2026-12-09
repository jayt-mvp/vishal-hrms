import { Alert, Loader, ScrollArea, Text } from '@mantine/core';
import { IconCheck, IconEdit, IconFileUpload, IconLogout, IconPlus, IconSend, IconShieldCheck, IconX } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { FIELD_LABELS, docLabel, type DocType } from '@hrms/shared';
import { api } from '../lib/api.ts';
import { fmtDateTime } from './data.ts';

interface Entry {
  at: string;
  action: string;
  summary: string;
  byName: string;
  remarks?: string;
  fields?: string[];
  changes?: Record<string, { from: unknown; to: unknown }>;
}

const ICON: Record<string, { icon: typeof IconCheck; color: string }> = {
  create: { icon: IconPlus, color: 'gray' },
  edit: { icon: IconEdit, color: 'gray' },
  correct: { icon: IconEdit, color: 'orange' }, // Super Admin correction after approval (with reason)
  shift: { icon: IconEdit, color: 'gray' },
  document: { icon: IconFileUpload, color: 'gray' },
  consent: { icon: IconShieldCheck, color: 'gray' },
  submit: { icon: IconSend, color: 'blue' },
  resubmit: { icon: IconSend, color: 'blue' },
  reject: { icon: IconX, color: 'red' },
  approve: { icon: IconCheck, color: 'green' },
  exit: { icon: IconLogout, color: 'dark' },
  'exit-scheduled': { icon: IconLogout, color: 'orange' },
  'exit-cancel': { icon: IconX, color: 'gray' },
  remove: { icon: IconX, color: 'dark' },
};
const label = (f: string) => (f === 'previousService' ? 'Work history' : (FIELD_LABELS as Record<string, string>)[f] ?? docLabel(f as DocType));

/**
 * Full history of a registration: every edit, upload, submission and decision, newest first.
 * A vertical timeline: one event per row, cards alternating left and right of a centre line when
 * there is room (≥ 640 px), a single column with the line on the left in narrower places.
 * Layout lives in styles.css (.ve-tl).
 */
export function History({ employeeId, maxHeight }: { employeeId: string; maxHeight?: string | number }) {
  const q = useQuery({ queryKey: ['employee-history', employeeId], queryFn: () => api<{ items: Entry[] }>(`/employees/${employeeId}/history`) });
  if (q.isLoading) return <Loader />;
  if (q.isError) return <Alert color="red">{(q.error as Error).message}</Alert>;
  const items = q.data!.items;
  if (!items.length) return <Text size="sm" c="dimmed">Nothing recorded yet.</Text>;
  const timeline = (
    <div className="ve-tl">
      <ol className="ve-tl-list">
        {items.map((h, i) => {
          const m = ICON[h.action] ?? ICON.edit;
          const color = m.color === 'gray' ? 'var(--mantine-color-gray-5)' : m.color === 'dark' ? 'var(--mantine-color-dark-5)' : `var(--mantine-color-${m.color}-6)`;
          const when = fmtDateTime(h.at);
          return (
            <li key={i} className={`ve-tl-item ${i % 2 ? 've-tl-right' : 've-tl-left'}`}>
              <span className="ve-tl-dot" style={{ background: color }} aria-hidden>
                <m.icon size={14} color="#fff" stroke={2.4} />
              </span>
              <Text className="ve-tl-when" size="xs" c="dimmed" fw={500}>{when}</Text>
              <div className="ve-tl-card" style={{ borderTopColor: color }}>
                <Text size="sm" fw={600}>{h.summary}</Text>
                <Text size="xs" c="dimmed" mt={2}>
                  {h.byName}
                  <span className="ve-tl-when-inline"> · {when}</span>
                </Text>
                {h.remarks && <Text size="sm" mt={6}>“{h.remarks}”</Text>}
                {h.fields && h.fields.length > 0 && <Text size="xs" c="red" mt={4}>Flagged: {h.fields.map(label).join(', ')}</Text>}
                {h.changes && (
                  <div className="ve-tl-changes">
                    {Object.entries(h.changes).slice(0, 8).map(([k, v]) => (
                      <Text key={k} size="xs" c="dimmed">{label(k)}: {String(v.from || '—')} → {String(v.to || '—')}</Text>
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
  // a long log scrolls inside its own box (employee page) instead of stretching the page
  return maxHeight ? (
    <ScrollArea.Autosize mah={maxHeight} type="auto" offsetScrollbars>
      {timeline}
    </ScrollArea.Autosize>
  ) : (
    timeline
  );
}
