import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, NumberInput, SimpleGrid, Stack, Switch, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconEdit, IconInfoCircle, IconLock, IconPlus } from '@tabler/icons-react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { istTime, nextUin, validateCompany, type CompanyView, type Page } from '@hrms/shared';
import { TablePager, usePaging } from '../components/TablePager.tsx';
import { CompanyBadge } from '../components/CompanyBadge.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { api, ApiError } from '../lib/api.ts';
import { tidyKeepingCaret } from '../lib/caret.ts';
import { useCompanies } from '../lib/companies.ts';

interface LogRow {
  id: string;
  at: string;
  summary: string;
  actor: { name: string };
  changes?: Record<string, { from: unknown; to: unknown }>;
  meta?: { reason?: string; company?: string };
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const lastInUse = (c: Pick<CompanyView, 'prefix' | 'digits' | 'last'>) => (c.last ? nextUin({ ...c, last: c.last - 1 }) : '—');

/**
 * Group companies and their employee numbers (09 Dec 2026 – replaces Serial numbers). Each company
 * has its own prefix and counter; HO approval gives the employee the next number of their company.
 */
export function CompaniesPage() {
  const companies = useCompanies();
  const [editing, setEditing] = useState<CompanyView | 'new' | null>(null);
  const paging = usePaging('companies-log');
  const logQ = useQuery({
    queryKey: ['companies', 'log', paging.query],
    queryFn: () => api<Page<LogRow>>('/companies/log', { query: paging.query }),
    placeholderData: keepPreviousData,
  });
  const log = logQ.data?.items ?? [];

  if (companies.isLoading) return <Loader />;
  if (companies.isError) return <Alert color="red">{(companies.error as Error).message}</Alert>;
  const list = companies.data ?? [];

  return (
    <>
      <PageHeader
        title="Companies"
        subtitle="The group companies and their employee numbers – each company has its own series, given when HO approves a registration"
        actions={<Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>Add company</Button>}
      />

      <Card p={0} mb="lg">
        <Table.ScrollContainer minWidth={760}>
          <Table verticalSpacing="sm" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Company</Table.Th>
                <Table.Th>Number format</Table.Th>
                <Table.Th>Last number in use</Table.Th>
                <Table.Th>Next number</Table.Th>
                <Table.Th ta="right">Issued by HRMS</Table.Th>
                <Table.Th w={60} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {list.map((c) => (
                <Table.Tr key={c.code} style={{ cursor: 'pointer', opacity: c.active ? 1 : 0.6 }} onClick={() => setEditing(c)}>
                  <Table.Td>
                    <Group gap="sm" wrap="nowrap">
                      <CompanyBadge code={c.code} />
                      <div>
                        <Text size="sm" fw={500}>{c.name}</Text>
                        {!c.active && <Badge size="xs" color="gray" variant="light">Switched off</Badge>}
                      </div>
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={6} wrap="nowrap">
                      <Text size="sm" ff="monospace">{c.prefix} + {c.digits} digits</Text>
                      {c.formatLocked && (
                        <Tooltip label="Fixed – numbers have been issued in this format">
                          <IconLock size={14} color="var(--mantine-color-dimmed)" />
                        </Tooltip>
                      )}
                    </Group>
                  </Table.Td>
                  <Table.Td><Text size="sm" ff="monospace">{lastInUse(c)}</Text></Table.Td>
                  <Table.Td><Badge variant="light" size="lg" ff="monospace">{c.next}</Badge></Table.Td>
                  <Table.Td ta="right"><Text size="sm">{c.issuedCount}</Text></Table.Td>
                  <Table.Td>
                    <Button variant="subtle" size="compact-sm" aria-label={`Edit ${c.code}`} onClick={(e) => { e.stopPropagation(); setEditing(c); }}>
                      <IconEdit size={16} />
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Card>

      <Card p={0}>
        <Group px="lg" pt="md" pb="xs">
          <div>
            <Text fw={600}>Change log</Text>
            <Text size="xs" c="dimmed">Companies added or changed, and every change to a number series, newest first</Text>
          </div>
        </Group>
        <Table.ScrollContainer minWidth={560}>
          <Table verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr><Table.Th>When</Table.Th><Table.Th>Company</Table.Th><Table.Th>Change</Table.Th></Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {logQ.data && !log.length && <Table.Tr><Table.Td colSpan={3}><Text c="dimmed" ta="center" p="md" size="sm">No changes yet</Text></Table.Td></Table.Tr>}
              {log.map((l) => (
                <Table.Tr key={l.id}>
                  <Table.Td>
                    <Text size="sm">{fmtDate(l.at)}</Text>
                    <Text size="xs" c="dimmed">{istTime(new Date(l.at))} · {l.actor.name}</Text>
                  </Table.Td>
                  <Table.Td>{l.meta?.company ? <CompanyBadge code={l.meta.company} /> : <Text size="xs" c="dimmed">All (before 09 Dec 2026)</Text>}</Table.Td>
                  <Table.Td>
                    {Object.entries(l.changes ?? {}).map(([k, v]) => (
                      <Text key={k} size="xs"><b>{k}</b>: {v.from === null ? '' : `${String(v.from)} → `}{String(v.to)}</Text>
                    ))}
                    {l.meta?.reason && <Text size="xs" c="dimmed">Reason: {l.meta.reason}</Text>}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <TablePager paging={paging} data={logQ.data} noun="changes" />
      </Card>

      <CompanyModal company={editing} all={list} onClose={() => setEditing(null)} />
    </>
  );
}

function CompanyModal({ company, all, onClose }: { company: CompanyView | 'new' | null; all: CompanyView[]; onClose: () => void }) {
  const qc = useQueryClient();
  const cur = company && company !== 'new' ? company : null;
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [active, setActive] = useState(true);
  const [prefix, setPrefix] = useState('');
  const [digits, setDigits] = useState<number | string>(6);
  const [last, setLast] = useState<number | string>(0);
  // a new company's prefix follows its code until it is typed in (letters only, up to 5)
  const [prefixTyped, setPrefixTyped] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!company) return;
    setCode(cur?.code ?? '');
    setName(cur?.name ?? '');
    setActive(cur?.active ?? true);
    setPrefix(cur?.prefix ?? '');
    setDigits(cur?.digits ?? 6);
    setLast(cur?.last ?? 0);
    setPrefixTyped(false);
    setErrors({});
  }, [company]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      cur ? api<CompanyView>(`/companies/${encodeURIComponent(cur.code)}`, { method: 'PUT', body }) : api<CompanyView>('/companies', { method: 'POST', body }),
    onSuccess: (r) => {
      notifications.show({ color: 'green', title: cur ? `${r.code} updated` : `${r.code} added`, message: `Next employee number: ${r.next}` });
      void qc.invalidateQueries({ queryKey: ['companies'] });
      onClose();
    },
    onError: (e) => {
      const f = e instanceof ApiError ? (e.details as { fields?: Record<string, string> })?.fields : undefined;
      setErrors(f ?? { form: e.message });
    },
  });

  // only what changed is sent; the API checks the same rules
  const body: Record<string, unknown> = {};
  if (!cur) Object.assign(body, { code, name, prefix, digits: Number(digits), last: Number(last) || 0 });
  else {
    if (name !== cur.name) body.name = name;
    if (active !== cur.active) body.active = active;
    if (prefix !== cur.prefix) body.prefix = prefix;
    if (Number(digits) !== cur.digits) body.digits = Number(digits);
    if (Number(last) !== cur.last) body.last = Number(last);
  }
  const seriesChanged = !cur || ['prefix', 'digits', 'last'].some((k) => k in body);
  const preview = (() => {
    try {
      return nextUin({ prefix: prefix || '?', digits: Number(digits) || 6, last: Number(last) || 0 });
    } catch {
      return '—';
    }
  })();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const others = all.filter((c) => c.code !== cur?.code);
    const { errors: errs } = validateCompany(body, cur, others);
    setErrors(errs);
    if (!Object.keys(errs).length) save.mutate(body);
  }

  return (
    <Modal opened={company !== null} onClose={onClose} title={cur ? `${cur.code} – ${cur.name}` : 'Add company'} size="lg">
      <form onSubmit={submit}>
        <Stack>
          {errors.form && <Alert color="red">{errors.form}</Alert>}
          <SimpleGrid cols={{ base: 1, xs: 3 }}>
            <TextInput
              label="Code"
              description={cur ? 'Cannot be changed' : 'Short code on sites and employees'}
              placeholder="VEPL"
              value={code}
              onChange={(e) => {
                const v = tidyKeepingCaret(e.currentTarget, code, (x) => x.toUpperCase());
                setCode(v);
                if (!prefixTyped) setPrefix(/^[A-Z]{1,5}$/.test(v) ? v : '');
              }}
              disabled={Boolean(cur)}
              rightSection={cur ? <IconLock size={14} /> : undefined}
              error={errors.code}
              withAsterisk={!cur}
            />
            <TextInput label="Company name" placeholder="Vrishal Engineering Pvt. Ltd." value={name} onChange={(e) => setName(e.currentTarget.value)} error={errors.name} withAsterisk style={{ gridColumn: 'span 2' }} />
          </SimpleGrid>
          {cur && (
            <Switch
              label="Switched on"
              description="Switched off: not offered for new sites or employees. Numbers already issued stay."
              checked={active}
              onChange={(e) => setActive(e.currentTarget.checked)}
              error={errors.active}
            />
          )}

          <Text fw={600} size="sm" mt="xs">Employee numbers</Text>
          <SimpleGrid cols={{ base: 1, xs: 3 }}>
            <TextInput
              label="Prefix"
              description={cur?.formatLocked ? 'Fixed – numbers issued' : 'Letters only, can be the code'}
              placeholder={cur ? cur.code : code || 'VEPL'}
              value={prefix}
              onChange={(e) => {
                setPrefixTyped(true);
                setPrefix(tidyKeepingCaret(e.currentTarget, prefix, (v) => v.toUpperCase()));
              }}
              disabled={cur?.formatLocked}
              rightSection={cur?.formatLocked ? <IconLock size={14} /> : undefined}
              error={errors.prefix}
              withAsterisk
            />
            <NumberInput label="Digits" description="4 to 10" value={digits} onChange={setDigits} min={cur?.formatLocked ? cur.digits : 4} max={10} error={errors.digits} />
            <NumberInput
              label="Last number in use"
              description={cur ? `Now ${cur.last}. Can only go up.` : '0 to start from 1'}
              value={last}
              onChange={setLast}
              min={cur?.last ?? 0}
              thousandSeparator=","
              error={errors.last}
            />
          </SimpleGrid>
          <Group gap={6}>
            <Text size="sm">Next number will be</Text>
            <Badge size="lg" variant="light" ff="monospace">{preview}</Badge>
          </Group>
          {seriesChanged && (
            <Alert variant="light" color="gray" icon={<IconInfoCircle size={18} />}>
              The counter only moves forward, so no number is given twice. Prefix and digits are fixed once the first number is issued.
              {!cur && ' To carry on from a paper register, set Last number in use to the last number already given out.'}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>{cur ? 'Save changes' : 'Add company'}</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
