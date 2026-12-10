import { tidyKeepingCaret } from '../lib/caret.ts';
import { useState, type ReactNode } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ActionIcon,
  Alert,
  Autocomplete,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { DatePickerInput, TimeInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconDots, IconPencil, IconPlus, IconPower, IconSearch, IconTrash } from '@tabler/icons-react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MASTER_ID_FIELD, MASTER_LABELS, MASTER_VALIDATORS, type MasterKind, type MasterTypes, type Page } from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { MobileInput } from './MobileInput.tsx';
import { TablePager, usePaging } from './TablePager.tsx';

export interface FieldDef {
  name: string;
  label: string;
  kind: 'text' | 'mobile' | 'textarea' | 'select' | 'multiselect' | 'time' | 'date' | 'switch' | 'autocomplete';
  options?: { value: string; label: string }[];
  /** Suggestions for an autocomplete field (free text is still allowed) */
  suggestions?: string[];
  placeholder?: string;
  description?: string;
  required?: boolean;
  /** Identifier field: entered on create, read-only afterwards */
  isId?: boolean;
  /** Take the full row in the two-column form */
  wide?: boolean;
  upper?: boolean;
  /** Always read-only (e.g. the site when the list is opened from a site page) */
  locked?: boolean;
  /** switch: shown on when the saved row has no value yet (older rows) */
  defaultOn?: boolean;
  /** Which form section it sits in (see MasterCrud `sections`) */
  section?: string;
  /** Own input in place of the standard one */
  render?: (p: { value: unknown; onChange: (v: unknown) => void; error?: string; disabled?: boolean }) => ReactNode;
}

/** A heading in the add / edit form; fields name it in `section`. */
export interface SectionDef {
  key: string;
  title: string;
  description?: string;
  /** Switch tiles per row from tablet width up (default 2) */
  tileCols?: number;
}

/** A switch as a tile you can click anywhere on; lit up when on. */
function SwitchTile({ f, value, onChange, disabled }: { f: FieldDef; value: unknown; onChange: (v: unknown) => void; disabled?: boolean }) {
  const on = value === undefined ? Boolean(f.defaultOn) : Boolean(value);
  return (
    <Paper
      component="label"
      withBorder
      radius="md"
      p="sm"
      style={{
        cursor: disabled ? 'not-allowed' : 'pointer',
        borderColor: on ? 'var(--mantine-primary-color-filled)' : undefined,
        background: on ? 'var(--mantine-primary-color-light)' : undefined,
        transition: 'background 120ms, border-color 120ms',
      }}
    >
      <Group justify="space-between" wrap="nowrap" align="flex-start" gap="sm">
        <div>
          <Text size="sm" fw={500}>{f.label}</Text>
          {f.description && <Text size="xs" c="dimmed" mt={2}>{f.description}</Text>}
        </div>
        <Switch checked={on} onChange={(e) => onChange(e.currentTarget.checked)} disabled={disabled} aria-label={f.label} mt={2} />
      </Group>
    </Paper>
  );
}

export interface ColumnDef<T> {
  label: string;
  render: (row: T) => ReactNode;
  w?: number;
}

type Row = Record<string, unknown>;

/** Every row of a master kind – for dropdowns and name lookups. */
export function useMaster<K extends MasterKind>(kind: K) {
  return useQuery({ queryKey: ['master', kind], queryFn: () => api<{ items: MasterTypes[K][] }>(`/${kind}`).then((r) => r.items) });
}

type MasterPage<K extends MasterKind> = Page<MasterTypes[K]> & { activeCount: number; inactiveCount: number };

/** One page of a master table; search, switched-off rows and Site HR scope are applied by the API. */
function useMasterPage<K extends MasterKind>(kind: K, filters: { q: string; inactive: boolean; extra?: Record<string, string> }, query: Record<string, string>) {
  return useQuery({
    queryKey: ['master', kind, 'page', filters, query],
    queryFn: () => api<MasterPage<K>>(`/${kind}`, { query: { ...filters.extra, ...query, q: filters.q || undefined, inactive: filters.inactive ? '1' : undefined } }),
    placeholderData: keepPreviousData,
  });
}

function FieldInput({ f, value, onChange, error, disabled }: { f: FieldDef; value: unknown; onChange: (v: unknown) => void; error?: string; disabled?: boolean }) {
  if (f.render) return <>{f.render({ value, onChange, error, disabled })}</>;
  const common = { label: f.label, description: f.description, placeholder: f.placeholder, error, disabled, withAsterisk: f.required };
  switch (f.kind) {
    case 'mobile':
      return <MobileInput {...common} value={String(value ?? '')} onChange={onChange} />;
    case 'textarea':
      return <Textarea {...common} autosize minRows={2} value={String(value ?? '')} onChange={(e) => onChange(e.currentTarget.value)} />;
    case 'select':
      return <Select {...common} data={f.options ?? []} value={(value as string) || null} onChange={(v) => onChange(v ?? '')} searchable allowDeselect={false} />;
    case 'multiselect':
      return <MultiSelect {...common} data={f.options ?? []} value={(value as string[]) ?? []} onChange={onChange} searchable clearable />;
    case 'time':
      return <TimeInput {...common} value={String(value ?? '')} onChange={(e) => onChange(e.currentTarget.value)} />;
    case 'date':
      return <DatePickerInput {...common} value={(value as string) || null} onChange={(v) => onChange(v ?? '')} valueFormat="DD MMM YYYY" clearable={false} />;
    case 'autocomplete':
      return <Autocomplete {...common} data={f.suggestions ?? []} value={String(value ?? '')} onChange={onChange} />;
    case 'switch':
      return <Switch label={f.label} description={f.description} checked={value === undefined ? Boolean(f.defaultOn) : Boolean(value)} onChange={(e) => onChange(e.currentTarget.checked)} disabled={disabled} mt="md" />;
    default:
      return (
        <TextInput
          {...common}
          value={String(value ?? '')}
          onChange={(e) => onChange(f.upper ? tidyKeepingCaret(e.currentTarget, String(value ?? ''), (v) => v.toUpperCase()) : e.currentTarget.value)}
        />
      );
  }
}

/**
 * List + search + add/edit form for one master kind. Validation is the same code the API runs
 * (shared/masters.ts); the server's field errors are shown on the same inputs.
 */
export function MasterCrud<K extends MasterKind>({
  kind,
  title,
  subtitle,
  columns,
  fields,
  defaults,
  canEdit,
  allowDelete,
  onRowClick,
  filter,
  toolbar,
  onChanged,
  sections,
}: {
  kind: K;
  title: string;
  subtitle: string;
  columns: ColumnDef<MasterTypes[K]>[];
  fields: FieldDef[];
  defaults: Row;
  canEdit: boolean;
  allowDelete?: boolean;
  /** Opens a detail page for the row */
  onRowClick?: (row: MasterTypes[K]) => void;
  /** Extra list filter sent to the API, e.g. { site: 'HO' } */
  filter?: Record<string, string>;
  /** Extra controls (filters) shown before the search box */
  toolbar?: ReactNode;
  /** Group the add / edit form under headings; switches in a section show as tiles */
  sections?: SectionDef[];
  /** After any add / edit / switch on-off / delete */
  onChanged?: () => void;
}) {
  const qc = useQueryClient();
  const idField = MASTER_ID_FIELD[kind];
  const label = MASTER_LABELS[kind].one;
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search.trim(), 250);
  const [showOff, setShowOff] = useState(false);
  const paging = usePaging(`master-${kind}`, [debounced, showOff, JSON.stringify(filter ?? {})]);
  const q = useMasterPage(kind, { q: debounced, inactive: showOff, extra: filter }, paging.query);
  const [editing, setEditing] = useState<{ row: MasterTypes[K] | null } | null>(null);
  const [form, setForm] = useState<Row>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MasterTypes[K] | null>(null);

  const idOf = (r: MasterTypes[K]) => String((r as unknown as Row)[idField]);
  const refresh = () => {
    onChanged?.();
    return qc.invalidateQueries({ queryKey: ['master', kind] }); // the full list and every page
  };
  const onFail = (e: Error) => {
    const fieldErrs = e instanceof ApiError ? (e.details as { fields?: Record<string, string> } | undefined)?.fields : undefined;
    if (fieldErrs) setErrors(fieldErrs);
    setServerError(e.message);
  };

  const save = useMutation({
    mutationFn: (body: Row) =>
      editing?.row ? api<MasterTypes[K]>(`/${kind}/${encodeURIComponent(idOf(editing.row))}`, { method: 'PUT', body }) : api<MasterTypes[K]>(`/${kind}`, { method: 'POST', body }),
    onSuccess: () => {
      notifications.show({ color: 'green', message: `${label} ${editing?.row ? 'updated' : 'added'}` });
      setEditing(null);
      void refresh();
    },
    onError: onFail,
  });
  const toggle = useMutation({
    mutationFn: (r: MasterTypes[K]) => api(`/${kind}/${encodeURIComponent(idOf(r))}`, { method: 'PUT', body: { active: !r.active } }),
    onSuccess: () => void refresh(),
    onError: (e) => notifications.show({ color: 'red', message: e.message }),
  });
  const remove = useMutation({
    mutationFn: (r: MasterTypes[K]) => api(`/${kind}/${encodeURIComponent(idOf(r))}`, { method: 'DELETE' }),
    onSuccess: () => {
      setConfirmDelete(null);
      void refresh();
    },
    onError: (e) => notifications.show({ color: 'red', message: e.message }),
  });

  function open(row: MasterTypes[K] | null) {
    setForm(row ? { ...(row as unknown as Row) } : { ...defaults });
    setErrors({});
    setServerError(null);
    setEditing({ row });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    const body: Row = {};
    for (const f of fields) if (!(editing?.row && f.isId)) body[f.name] = form[f.name];
    const { errors: errs } = MASTER_VALIDATORS[kind](editing?.row ? body : form, Boolean(editing?.row));
    setErrors(errs);
    if (Object.keys(errs).length) return;
    save.mutate(editing?.row ? body : form);
  }

  const input = (f: FieldDef) => (
    <div key={f.name} style={f.wide ? { gridColumn: '1 / -1' } : undefined}>
      <FieldInput
        f={f}
        value={form[f.name]}
        onChange={(v) => setForm((cur) => ({ ...cur, [f.name]: v }))}
        error={errors[f.name]}
        disabled={Boolean(f.locked || (editing?.row && f.isId))}
      />
    </div>
  );

  const rows = q.data?.items ?? [];
  const offCount = q.data?.inactiveCount ?? 0;

  return (
    <Card p={0}>
      <Group justify="space-between" px="lg" pt="md" pb="sm" wrap="wrap" gap="sm">
        <div>
          <Group gap="xs">
            <Text fw={600}>{title}</Text>
            {q.data && <Badge variant="light" color="gray">{q.data.activeCount}</Badge>}
          </Group>
          <Text size="xs" c="dimmed">{subtitle}</Text>
        </div>
        <Group gap="sm" wrap="wrap">
          {toolbar}
          <TextInput placeholder="Search" leftSection={<IconSearch size={16} />} value={search} onChange={(e) => setSearch(e.currentTarget.value)} w={200} />
          {offCount > 0 && <Switch label={`Show switched off (${offCount})`} checked={showOff} onChange={(e) => setShowOff(e.currentTarget.checked)} size="sm" />}
          {canEdit && <Button leftSection={<IconPlus size={16} />} onClick={() => open(null)}>Add {label.toLowerCase()}</Button>}
        </Group>
      </Group>

      {q.isError && <Alert color="red" mx="lg" mb="md">{(q.error as Error).message}</Alert>}

      <Table.ScrollContainer minWidth={760}>
        <Table highlightOnHover verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              {columns.map((c) => <Table.Th key={c.label} w={c.w}>{c.label}</Table.Th>)}
              <Table.Th w={110}>Status</Table.Th>
              {canEdit && <Table.Th w={48} />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {q.isLoading && (
              <Table.Tr><Table.Td colSpan={columns.length + 2}><Group justify="center" p="md"><Loader size="sm" /></Group></Table.Td></Table.Tr>
            )}
            {!q.isLoading && !rows.length && (
              <Table.Tr>
                <Table.Td colSpan={columns.length + 2}>
                  <Text c="dimmed" ta="center" p="md">
                    {q.data && q.data.activeCount + q.data.inactiveCount > 0 ? 'Nothing matches' : `No ${MASTER_LABELS[kind].many.toLowerCase()} yet${canEdit ? ` – use “Add ${label.toLowerCase()}”` : ''}`}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {rows.map((r) => (
              <Table.Tr key={idOf(r)} opacity={r.active ? 1 : 0.55} onClick={onRowClick ? () => onRowClick(r) : undefined} style={onRowClick ? { cursor: 'pointer' } : undefined}>
                {columns.map((c) => <Table.Td key={c.label}>{c.render(r)}</Table.Td>)}
                <Table.Td>
                  <Badge variant="dot" color={r.active ? 'green' : 'gray'}>{r.active ? 'Active' : 'Switched off'}</Badge>
                </Table.Td>
                {canEdit && (
                  <Table.Td onClick={(e) => e.stopPropagation()}>
                    <Menu position="bottom-end" withinPortal>
                      <Menu.Target>
                        <ActionIcon variant="subtle" color="gray" aria-label="Actions"><IconDots size={18} /></ActionIcon>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => open(r)}>Edit</Menu.Item>
                        <Menu.Item leftSection={<IconPower size={16} />} onClick={() => toggle.mutate(r)}>
                          {r.active ? 'Switch off' : 'Switch on'}
                        </Menu.Item>
                        {allowDelete && (
                          <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={() => setConfirmDelete(r)}>Delete</Menu.Item>
                        )}
                      </Menu.Dropdown>
                    </Menu>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <TablePager paging={paging} data={q.data} noun={MASTER_LABELS[kind].many.toLowerCase()} />

      <Modal opened={editing !== null} onClose={() => setEditing(null)} title={`${editing?.row ? 'Edit' : 'Add'} ${label.toLowerCase()}`} size="lg">
        <form onSubmit={submit}>
          <Stack>
            {serverError && <Alert color="red">{serverError}</Alert>}
            {sections?.length ? (
              sections.map((sec, i) => {
                const mine = fields.filter((f) => f.section === sec.key);
                const inputs = mine.filter((f) => f.kind !== 'switch');
                const switches = mine.filter((f) => f.kind === 'switch');
                return (
                  <Stack key={sec.key} gap="sm">
                    {i > 0 && <Divider />}
                    <div>
                      <Text fw={600} size="sm">{sec.title}</Text>
                      {sec.description && <Text size="xs" c="dimmed">{sec.description}</Text>}
                    </div>
                    {inputs.length > 0 && <SimpleGrid cols={{ base: 1, sm: 2 }}>{inputs.map(input)}</SimpleGrid>}
                    {switches.length > 0 && (
                      <SimpleGrid cols={{ base: 1, sm: sec.tileCols ?? 2 }} spacing="sm">
                        {switches.map((f) => (
                          <SwitchTile key={f.name} f={f} value={form[f.name]} onChange={(v) => setForm((cur) => ({ ...cur, [f.name]: v }))} disabled={Boolean(f.locked)} />
                        ))}
                      </SimpleGrid>
                    )}
                  </Stack>
                );
              })
            ) : (
              <SimpleGrid cols={{ base: 1, sm: 2 }}>{fields.map(input)}</SimpleGrid>
            )}
            <Group justify="flex-end" mt="xs">
              <Button variant="default" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" loading={save.isPending}>{editing?.row ? 'Save changes' : `Add ${label.toLowerCase()}`}</Button>
            </Group>
          </Stack>
        </form>
      </Modal>

      <Modal opened={confirmDelete !== null} onClose={() => setConfirmDelete(null)} title={`Delete ${label.toLowerCase()}`}>
        <Stack>
          <Text size="sm">This removes it from the list for good. The audit trail keeps a record.</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmDelete(null)}>Cancel</Button>
            <Button color="red" loading={remove.isPending} onClick={() => confirmDelete && remove.mutate(confirmDelete)}>Delete</Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
