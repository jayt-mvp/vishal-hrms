import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Badge, Button, Card, Checkbox, Drawer, Group, Indicator, Loader, Menu, MultiSelect, Pill, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { useDebouncedValue, useDisclosure } from '@mantine/hooks';
import { IconAdjustmentsHorizontal, IconChevronDown, IconDownload, IconFilter, IconRefresh, IconUsers, IconSearch, IconUserPlus } from '@tabler/icons-react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  CATEGORY_LABELS,
  EMPLOYEE_CATEGORIES,
  EMPLOYEE_STATUS,
  SKILL_LABELS,
  SKILL_LEVELS,
  STATUS_LABELS,
  designationGroups,
  istDate,
  type Designation,
} from '@hrms/shared';
import { PageHeader } from '../components/PageHeader.tsx';
import { TablePager, usePaging } from '../components/TablePager.tsx';
import { useAuth } from '../auth/useAuth.ts';
import { StatusBadge } from '../employees/StatusBadge.tsx';
import { CompanyBadge } from '../components/CompanyBadge.tsx';
import { DateFilter, dateFilterLabel, dateFilterQuery, decodeDateFilter, encodeDateFilter } from '../components/DateFilter.tsx';
import { ExpiryFilter, decodeExpiry, encodeExpiry, expiryLabel, expiryQuery, isExpirySet } from '../components/ExpiryFilter.tsx';
import { EmployeeAvatar } from '../components/EmployeeAvatar.tsx';
import { fmtDate, fmtDateTime, useEmployees, useLookups } from '../employees/data.ts';
import { useCompanies } from '../lib/companies.ts';
import { DeleteModal, ExitModal, RowActions, type ActionTarget } from '../employees/EmployeeActions.tsx';
import { RejoinModal, type RejoinPerson } from '../employees/Rejoin.tsx';
import { exportEmployees } from '../employees/exportEmployees.ts';
import { notifications } from '@mantine/notifications';

/**
 * Status filter (03 Dec 2026): the normal statuses, several can be picked; it opens on Approved +
 * Active (the people working now – a scheduled exit shows as "Leaving on …"). Empty = all statuses.
 */
const DEFAULT_STATUSES = ['APPROVED', 'ACTIVE'];

/** Filters kept in the page address (09 Dec 2026): they survive a refresh or Back, and a link can be shared. */
type Patch = Record<string, string | string[] | null>;

export function EmployeesPage() {
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const lookups = useLookups();
  const companies = useCompanies();
  const [params, setParams] = useSearchParams();
  const update = (patch: Patch) =>
    setParams(
      (cur) => {
        const n = new URLSearchParams(cur);
        for (const [k, v] of Object.entries(patch)) {
          n.delete(k);
          if (Array.isArray(v)) v.forEach((x) => n.append(k, x));
          else if (v) n.set(k, v);
        }
        return n;
      },
      { replace: true },
    );
  const listParam = (k: string) => (params.get(k) ?? '').split(',').filter(Boolean);

  const [search, setSearch] = useState(() => params.get('q') ?? '');
  const [q] = useDebouncedValue(search, 250);
  useEffect(() => {
    if ((params.get('q') ?? '') !== q) update({ q: q || null });
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  // ?status= (also from the dashboard tiles), comma separated; none in the address = Approved + Active; "all" = every status
  const statuses = params.has('status')
    ? listParam('status').filter((x) => (EMPLOYEE_STATUS as readonly string[]).includes(x))
    : DEFAULT_STATUSES;
  const setStatuses = (v: string[]) => update({ status: v.join() === DEFAULT_STATUSES.join() ? null : v.length ? v.join(',') : 'all' });
  const sites = listParam('site');
  const designations = listParam('designation');
  const company = params.get('company');
  const contractor = params.get('contractor');
  // from the designation master: category grade, skill level and category (trade / department – names may hold commas)
  const category = params.get('grade');
  const skill = params.get('skill');
  const groups = params.getAll('cat');
  // joining date (is / before / after / in between) and when the medical certificate and police verification run out
  const dateFilter = decodeDateFilter(params.get('doj'));
  const medical = decodeExpiry(params.get('medical'));
  const police = decodeExpiry(params.get('police'));
  const dateQuery = { ...dateFilterQuery(dateFilter), ...expiryQuery('medical', medical), ...expiryQuery('police', police) };
  const showCerts = isExpirySet(medical) || isExpirySet(police);
  const [filtersOpen, filtersDrawer] = useDisclosure(false);
  // row ⋯ menu: one exit / delete dialog for the whole table
  const [exitFor, setExitFor] = useState<ActionTarget | null>(null);
  const [deleteFor, setDeleteFor] = useState<ActionTarget | null>(null);
  // rejoin (05 Dec 2026): exited people picked with the checkboxes, or one from the row menu
  const [picked, setPicked] = useState<Map<string, RejoinPerson>>(new Map());
  const [rejoinFor, setRejoinFor] = useState<RejoinPerson[] | null>(null);
  const canRejoin = can('employee.create');
  const paging = usePaging('employees', [q, statuses.join(), sites.join(), company, contractor, category, skill, groups.join('|'), designations.join(), JSON.stringify(dateQuery)]);
  // the filters on their own: the list adds the page, the export takes every match
  const filterQuery: Record<string, string | undefined> = {
    q,
    statuses: statuses.length ? statuses.join(',') : undefined,
    site: sites.length ? sites.join(',') : undefined,
    company: company ?? undefined,
    contractor: contractor ?? undefined,
    category: category ?? undefined,
    skill: skill ?? undefined,
    // JSON: category names may contain commas
    groups: groups.length ? JSON.stringify(groups) : undefined,
    designation: designations.length ? designations.join(',') : undefined,
    ...dateQuery,
  };
  const list = useEmployees({ ...filterQuery, ...paging.query });
  const [exporting, setExporting] = useState(false);
  // filtered = what the list shows now; all = every employee this login can see, any status
  const runExport = async (filtered: boolean) => {
    setExporting(true);
    try {
      const n = await exportEmployees(filtered ? filterQuery : {}, filtered ? 'filtered' : 'all');
      notifications.show({ color: 'green', title: 'Export ready', message: `${n} employee${n === 1 ? '' : 's'} saved to Excel` });
    } catch (e) {
      notifications.show({ color: 'red', title: 'Export failed', message: (e as Error).message });
    } finally {
      setExporting(false);
    }
  };

  const exitedOnPage = (list.data?.items ?? []).filter((e) => e.status === 'EXITED');
  const siteOpts = (lookups.sites.data ?? []).filter((s) => me?.allSites || me?.sites.includes(s.code)).map((s) => ({ value: s.code, label: `${s.code} – ${s.name}` }));
  // every designation (switched-off ones too: people may still hold them), grouped by trade / department
  const byGroup = new Map<string, Designation[]>();
  for (const d of [...(lookups.designations.data ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
    const g = d.group?.trim() || 'Other';
    byGroup.set(g, [...(byGroup.get(g) ?? []), d]);
  }
  const designationOpts = [...byGroup]
    .sort(([a], [b]) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b)))
    .map(([g, ds]) => ({ group: g, items: ds.map((d) => ({ value: d.id, label: d.active ? d.name : `${d.name} (switched off)` })) }));

  // what is applied, as removable chips; `panel` = set inside the Filters panel (counted on its button)
  const few = (xs: string[]) => (xs.length > 3 ? `${xs.slice(0, 3).join(', ')} +${xs.length - 3}` : xs.join(', '));
  type Chip = { key: string; label: string; panel: boolean; clear: Patch };
  const chips: Chip[] = [];
  const chip = (on: unknown, c: Chip) => on && chips.push(c);
  chip(sites.length, { key: 'site', label: `Sites: ${few(sites)}`, panel: false, clear: { site: null } });
  chip(designations.length, { key: 'designation', label: `Designation: ${few(designations.map((id) => lookups.designation(id)?.name ?? id))}`, panel: false, clear: { designation: null } });
  chip(company, { key: 'company', label: `Company: ${company}`, panel: true, clear: { company: null } });
  chip(contractor, { key: 'contractor', label: `Contractor: ${(contractor && lookups.contractorName(contractor)) || contractor}`, panel: true, clear: { contractor: null } });
  chip(groups.length, { key: 'cat', label: `Category: ${few(groups)}`, panel: true, clear: { cat: null } });
  chip(category, { key: 'grade', label: `Grade: ${CATEGORY_LABELS[category as keyof typeof CATEGORY_LABELS] ?? category}`, panel: true, clear: { grade: null } });
  chip(skill, { key: 'skill', label: `Skill: ${SKILL_LABELS[skill as keyof typeof SKILL_LABELS] ?? skill}`, panel: true, clear: { skill: null } });
  chip(dateFilterLabel(dateFilter), { key: 'doj', label: dateFilterLabel(dateFilter)!, panel: true, clear: { doj: null } });
  chip(expiryLabel('Medical', medical), { key: 'medical', label: expiryLabel('Medical', medical)!, panel: true, clear: { medical: null } });
  chip(expiryLabel('Police', police), { key: 'police', label: expiryLabel('Police', police)!, panel: true, clear: { police: null } });
  const inPanel = chips.filter((c) => c.panel);
  const resetPanel = () => update(Object.assign({}, ...inPanel.map((c) => c.clear)));
  const clearAll = () => {
    setSearch('');
    setParams(new URLSearchParams(), { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Employees"
        actions={
          <Group gap="sm">
            <Menu position="bottom-end" shadow="md" width={290}>
              <Menu.Target>
                <Button variant="default" leftSection={<IconDownload size={16} />} rightSection={<IconChevronDown size={14} />} loading={exporting}>
                  Export
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>Excel sheet, every detail of each employee</Menu.Label>
                <Menu.Item leftSection={<IconFilter size={16} />} onClick={() => void runExport(true)} disabled={list.data?.total === 0}>
                  <Text size="sm">Filtered employees{list.data ? ` (${list.data.total})` : ''}</Text>
                  <Text size="xs" c="dimmed">Only those matching the filters now</Text>
                </Menu.Item>
                <Menu.Item leftSection={<IconUsers size={16} />} onClick={() => void runExport(false)}>
                  <Text size="sm">All employees</Text>
                  <Text size="xs" c="dimmed">{me?.allSites ? 'Every site and status' : 'All your sites, every status'}</Text>
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
            {canRejoin && picked.size > 0 && (
              <Button variant="default" leftSection={<IconRefresh size={16} />} onClick={() => setRejoinFor([...picked.values()])}>
                Rejoin selected ({picked.size})
              </Button>
            )}
            {can('employee.create') && (
              <Button component={Link} to="/employees/new" leftSection={<IconUserPlus size={16} />}>New registration</Button>
            )}
          </Group>
        }
      />
      <Group mb={chips.length ? 'xs' : 'md'} gap="sm" wrap="wrap">
        <TextInput placeholder="Name, GP number or mobile" leftSection={<IconSearch size={16} />} value={search} onChange={(e) => setSearch(e.currentTarget.value)} w={{ base: '100%', xs: 260 }} />
        <MultiSelect
          aria-label="Status"
          placeholder={statuses.length ? undefined : 'All statuses'}
          data={EMPLOYEE_STATUS.map((s) => ({ value: s, label: STATUS_LABELS[s] }))}
          value={statuses}
          onChange={setStatuses}
          clearable
          w={{ base: '100%', xs: 280 }}
        />
        <MultiSelect aria-label="Sites" placeholder={sites.length ? undefined : 'All sites'} data={siteOpts} value={sites} onChange={(v) => update({ site: v.join(',') || null })} clearable searchable w={{ base: '100%', xs: 220 }} />
        <MultiSelect aria-label="Designations" placeholder={designations.length ? undefined : 'All designations'} data={designationOpts} value={designations} onChange={(v) => update({ designation: v.join(',') || null })} clearable searchable w={{ base: '100%', xs: 240 }} />
        <Indicator label={inPanel.length} size={18} disabled={!inPanel.length} offset={4}>
          <Button variant={inPanel.length ? 'light' : 'default'} leftSection={<IconAdjustmentsHorizontal size={16} />} onClick={filtersDrawer.open}>
            Filters
          </Button>
        </Indicator>
      </Group>
      {chips.length > 0 && (
        <Group gap={6} mb="md">
          {chips.map((c) => (
            <Pill key={c.key} withRemoveButton onRemove={() => update(c.clear)} removeButtonProps={{ 'aria-label': `Remove ${c.label}` }}>
              {c.label}
            </Pill>
          ))}
          <Button variant="subtle" size="compact-sm" onClick={clearAll}>Clear all</Button>
        </Group>
      )}

      {/* header and footer stay put; only the fields in between scroll */}
      <Drawer
        opened={filtersOpen}
        onClose={filtersDrawer.close}
        position="right"
        size="sm"
        title={<Text fw={600}>Filters</Text>}
        styles={{
          content: { display: 'flex', flexDirection: 'column', overflow: 'hidden' },
          header: { borderBottom: '1px solid var(--mantine-color-gray-3)' },
          body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 0 },
        }}
      >
        <Stack gap="lg" p="md" style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain' }}>
          <FilterSection title="Work">
            <Select label="Company" placeholder="All companies" data={(companies.data ?? []).map((c) => ({ value: c.code, label: `${c.code} – ${c.name}` }))} value={company} onChange={(v) => update({ company: v })} clearable comboboxProps={{ withinPortal: true }} />
            <Select
              label="Contractor"
              placeholder="All contractors"
              data={(lookups.contractors.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
              value={contractor}
              onChange={(v) => update({ contractor: v })}
              clearable
              searchable
            />
          </FilterSection>
          <FilterSection title="Role">
            <MultiSelect label="Category" placeholder={groups.length ? undefined : 'All categories'} data={designationGroups(lookups.designations.data)} value={groups} onChange={(v) => update({ cat: v })} clearable searchable />
            <Select label="Grade" placeholder="All grades" data={EMPLOYEE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))} value={category} onChange={(v) => update({ grade: v })} clearable />
            <Select label="Skill level" placeholder="All skill levels" data={SKILL_LEVELS.map((x) => ({ value: x, label: SKILL_LABELS[x] }))} value={skill} onChange={(v) => update({ skill: v })} clearable />
          </FilterSection>
          <FilterSection title="Dates">
            <DateFilter value={dateFilter} onChange={(v) => update({ doj: encodeDateFilter(v) })} fullWidth />
          </FilterSection>
          <FilterSection title="Certificates">
            <ExpiryFilter label="Medical certificate: any" short="Medical" value={medical} onChange={(v) => update({ medical: encodeExpiry(v) })} fullWidth />
            <ExpiryFilter label="Police verification: any" short="Police" value={police} onChange={(v) => update({ police: encodeExpiry(v) })} fullWidth />
          </FilterSection>
        </Stack>
        <Group
          justify="space-between"
          p="md"
          style={{ flexShrink: 0, borderTop: '1px solid var(--mantine-color-gray-3)', background: 'var(--mantine-color-body)' }}
        >
          <Button variant="subtle" onClick={resetPanel} disabled={!inPanel.length}>Reset all</Button>
          <Button onClick={filtersDrawer.close}>{list.data ? `Show ${list.data.total} employees` : 'Done'}</Button>
        </Group>
      </Drawer>
      {list.isError && <Alert color="red" mb="md">{(list.error as Error).message}</Alert>}
      <Card p={0}>
        <Group px="lg" pt="md" pb="xs" justify="space-between">
          <Text fw={600}>{statuses.length ? statuses.map((x) => STATUS_LABELS[x as keyof typeof STATUS_LABELS]).join(' · ') : 'All statuses'}</Text>
          <Group gap="sm">
            {picked.size > 0 && (
              <>
                <Text size="sm">{picked.size} exited picked</Text>
                <Button size="compact-sm" variant="subtle" onClick={() => setPicked(new Map())}>Clear</Button>
                <Button size="compact-sm" leftSection={<IconRefresh size={14} />} onClick={() => setRejoinFor([...picked.values()])}>Rejoin selected</Button>
              </>
            )}
            {canRejoin && !picked.size && exitedOnPage.length > 0 && <Text size="sm" c="dimmed">Tick exited employees to rejoin them together ·</Text>}
            {list.data && <Text size="sm" c="dimmed">{list.data.total} found</Text>}
          </Group>
        </Group>
        <Table.ScrollContainer minWidth={900}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                {canRejoin && (
                  <Table.Th w={36}>
                    <Checkbox
                      aria-label="Pick every exited employee on this page"
                      title="Pick every exited employee on this page (for Rejoin)"
                      disabled={!exitedOnPage.length}
                      checked={exitedOnPage.length > 0 && exitedOnPage.every((e) => picked.has(e.id))}
                      indeterminate={exitedOnPage.some((e) => picked.has(e.id)) && !exitedOnPage.every((e) => picked.has(e.id))}
                      onChange={(ev) => {
                        const on = ev.currentTarget.checked;
                        setPicked((m) => {
                          const n = new Map(m);
                          for (const e of exitedOnPage) on ? n.set(e.id, { id: e.id, name: e.name, uin: e.uin }) : n.delete(e.id);
                          return n;
                        });
                      }}
                    />
                  </Table.Th>
                )}
                <Table.Th>Employee</Table.Th>
                <Table.Th>Number</Table.Th>
                <Table.Th>Company</Table.Th>
                <Table.Th>Site</Table.Th>
                <Table.Th>Designation</Table.Th>
                <Table.Th>Joined</Table.Th>
                {showCerts && <Table.Th>Certificates valid until</Table.Th>}
                <Table.Th>Status</Table.Th>
                <Table.Th>Updated</Table.Th>
                <Table.Th w={48} aria-label="Actions" />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {list.isLoading && <Table.Tr><Table.Td colSpan={(canRejoin ? 10 : 9) + (showCerts ? 1 : 0)}><Group justify="center" p="md"><Loader size="sm" /></Group></Table.Td></Table.Tr>}
              {list.data && !list.data.items.length && (
                <Table.Tr><Table.Td colSpan={(canRejoin ? 10 : 9) + (showCerts ? 1 : 0)}><Text ta="center" c="dimmed" p="md">Nothing matches – change the status filter to see drafts, pending, rejected or exited</Text></Table.Td></Table.Tr>
              )}
              {list.data?.items.map((e) => (
                <Table.Tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/employees/${e.id}`)}>
                  {canRejoin && (
                    <Table.Td onClick={(ev) => ev.stopPropagation()}>
                      {e.status === 'EXITED' && (
                        <Checkbox
                          aria-label={`Pick ${e.name} for rejoin`}
                          checked={picked.has(e.id)}
                          onChange={(ev) => {
                            const on = ev.currentTarget.checked;
                            setPicked((m) => {
                              const n = new Map(m);
                              on ? n.set(e.id, { id: e.id, name: e.name, uin: e.uin }) : n.delete(e.id);
                              return n;
                            });
                          }}
                        />
                      )}
                    </Table.Td>
                  )}
                  <Table.Td>
                    <Group gap="sm" wrap="nowrap">
                      <EmployeeAvatar employee={e} size={36} />
                      <div>
                        <Text size="sm" fw={500}>{e.name || 'Unnamed draft'}</Text>
                        <Text size="xs" c="dimmed">{e.mobile || '—'}{e.registrationType === 'EXISTING' ? ' · existing employee' : ''}</Text>
                      </div>
                    </Group>
                  </Table.Td>
                  <Table.Td><Text size="sm" ff="monospace">{e.uin || '—'}</Text></Table.Td>
                  <Table.Td><CompanyBadge code={e.company} /></Table.Td>
                  <Table.Td><Text size="sm">{e.siteCode}</Text><Text size="xs" c="dimmed">{lookups.siteName(e.siteCode)}</Text></Table.Td>
                  <Table.Td><DesignationCell d={lookups.designation(e.designationId)} contractor={lookups.contractorName(e.contractorId)} /></Table.Td>
                  <Table.Td><Text size="sm">{fmtDate(e.doj)}</Text></Table.Td>
                  {showCerts && (
                    <Table.Td>
                      <CertExpiry label="Medical" date={e.medicalExpiry} />
                      <CertExpiry label="Police" date={e.policeExpiry} />
                    </Table.Td>
                  )}
                  <Table.Td>
                    <StatusBadge status={e.status} />
                    {e.rejoining && <Badge mt={4} size="xs" color="grape" variant="light" display="block">Rejoining</Badge>}
                    {e.exitDate && e.status !== 'EXITED' && <Badge mt={4} size="xs" color="orange" variant="light" display="block">Leaving {fmtDate(e.exitDate)}</Badge>}
                    {e.exitDate && e.status === 'EXITED' && <Text size="xs" c="dimmed">on {fmtDate(e.exitDate)}</Text>}
                    {e.rejectCount > 0 && e.status !== 'REJECTED' && <Text size="xs" c="dimmed">{e.rejectCount}× rejected before</Text>}
                  </Table.Td>
                  <Table.Td><Text size="xs" c="dimmed">{fmtDateTime(e.updatedAt)}</Text></Table.Td>
                  <Table.Td onClick={(ev) => ev.stopPropagation()}>
                    <RowActions
                      t={{ id: e.id, name: e.name || 'Unnamed draft', uin: e.uin, status: e.status, exitDate: e.exitDate, rejoining: e.rejoining }}
                      onExit={setExitFor}
                      onDelete={setDeleteFor}
                      onRejoin={(t) => setRejoinFor([{ id: t.id, name: t.name, uin: t.uin }])}
                    />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <TablePager paging={paging} data={list.data} noun="employees" />
      </Card>
      <ExitModal target={exitFor} onClose={() => setExitFor(null)} />
      <DeleteModal target={deleteFor} onClose={() => setDeleteFor(null)} />
      <RejoinModal opened={rejoinFor !== null} people={rejoinFor ?? []} onClose={() => setRejoinFor(null)} onStarted={() => setPicked(new Map())} />
    </>
  );
}

function FilterSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap="xs">
      <Text size="xs" fw={700} c="dimmed" tt="uppercase">{title}</Text>
      {children}
    </Stack>
  );
}

function CertExpiry({ label, date }: { label: string; date: string }) {
  const today = istDate();
  const color = !date ? 'dimmed' : date < today ? 'red' : undefined;
  return (
    <Text size="xs" c={color}>
      {label}: {date ? `${fmtDate(date)}${date < today ? ' (expired)' : ''}` : 'not given'}
    </Text>
  );
}

function DesignationCell({ d, contractor }: { d: Designation | undefined; contractor: string }) {
  if (!d) return <><Text size="sm">—</Text><Text size="xs" c="dimmed">{contractor}</Text></>;
  const grade = [d.group, `${CATEGORY_LABELS[d.category] ?? d.category} · ${SKILL_LABELS[d.skill]}`].filter(Boolean).join(' · ');
  return (
    <>
      <Text size="sm">{d.name}</Text>
      <Text size="xs" c="dimmed">{grade}</Text>
      <Text size="xs" c="dimmed">{contractor}</Text>
    </>
  );
}
