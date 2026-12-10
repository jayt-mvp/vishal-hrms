import { useLayoutEffect, useRef, useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { Link, useParams, useSearchParams } from 'react-router';
import {
  ActionIcon,
  Alert,
  Anchor,
  Avatar,
  Badge,
  Button,
  Card,
  Center,
  Paper,
  FileButton,
  Group,
  Loader,
  Menu,
  Modal,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconBarcode,
  IconBuildingFactory2,
  IconCalendarTime,
  IconCpu,
  IconMoon,
  IconSun,
  IconTag,
  IconClockHour4,
  IconDots,
  IconEye,
  IconFileText,
  IconFingerprint,
  IconLayoutDashboard,
  IconMail,
  IconPencil,
  IconPhone,
  IconTrash,
  IconUpload,
  IconUserCheck,
  IconUsers,
} from '@tabler/icons-react';
import { DocumentsPanel } from '../components/DocumentsPanel.tsx';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  SITE_DOC_MAX_BYTES,
  SITE_DOC_MIME_TYPES,
  SITE_DOC_TYPES,
  SITE_DOC_EXPIRY_WARN_DAYS,
  SITE_TYPE_LABELS,
  STATUS_LABELS,
  expiryState,
  timingOn,
  formatPhone,
  siteDocLabel,
  type Device,
  type EmployeeStatus,
  type EmployeeSummary,
  type Page,
  type Shift,
  type Site,
  type SiteDocument,
  siteCompanies,
} from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { companyName, useCompanies } from '../lib/companies.ts';
import { prepareUpload, reducedNote, type PreparedFile } from '../lib/compressImage.ts';
import { useAuth } from '../auth/useAuth.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { TablePager, usePaging } from '../components/TablePager.tsx';
import { StatusBadge } from '../employees/StatusBadge.tsx';
import { fmtDate, fmtDateTime, useEmployees, useLookups } from '../employees/data.ts';
import { ShiftsTab } from '../shifts/ShiftsTab.tsx';
import { DevicesTab } from './SitesPage.tsx';
import { shiftSummary } from '../shifts/data.ts';
import { EmployeeAvatar } from '../components/EmployeeAvatar.tsx';

interface Overview {
  site: Site;
  siteHrs: { sub: string; name: string; email: string; phone: string; enabled: boolean; status: string }[];
  shifts: Shift[];
  devices: Device[];
  employees: { working: number; inProgress: number; exited: number; byStatus: Record<EmployeeStatus, number> };
  documents: { total: number; expired: number; expiring: number };
  today: string;
}

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const TABS = ['overview', 'employees', 'shifts', 'devices', 'documents'] as const;
type TabKey = (typeof TABS)[number];

/** One site: its Site HR, who works there, its shifts, biometric machines and documents. */
export function SitePage() {
  const { code = '' } = useParams();
  const companies = useCompanies().data;
  const { can } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab: TabKey = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as TabKey) : 'overview';
  const setTab = (t: string | null) => setParams(t && t !== 'overview' ? { tab: t } : {}, { replace: true });

  const q = useQuery({ queryKey: ['site-overview', code], queryFn: () => api<Overview>(`/sites/${encodeURIComponent(code)}/overview`) });

  if (q.isLoading) return <Center h={300}><Loader /></Center>;
  if (q.isError || !q.data) {
    const notAllowed = q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404);
    return (
      <Stack>
        <PageHeader title="Site" crumb={code} />
        <Alert color="red" title={notAllowed ? 'Site not found' : 'Could not load the site'}>
          {notAllowed ? `${code} does not exist or is not one of your sites.` : (q.error as Error)?.message}{' '}
          <Anchor component={Link} to="/admin/sites">Back to sites</Anchor>
        </Alert>
      </Stack>
    );
  }

  const { site, employees, documents, shifts, devices, siteHrs } = q.data;
  const activeShifts = shifts.filter((s) => s.active);
  const docAlerts = documents.expired + documents.expiring;

  return (
    <Stack gap="md">
      <PageHeader
        title={site.name}
        crumb={site.code}
        subtitle={[site.code, siteCompanies(site).map((c) => companyName(companies, c)).join(', '), SITE_TYPE_LABELS[site.type], [site.city, site.state].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}
        actions={!site.active ? <Badge color="gray" size="lg">Inactive site</Badge> : undefined}
      />

      <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }} spacing="sm">
        <Kpi icon={IconUsers} label="Working here" value={employees.working} hint={employees.inProgress ? `${employees.inProgress} registrations in progress` : 'Approved employees'} onClick={() => setTab('employees')} />
        <Kpi icon={IconUserCheck} label="Site HR" value={siteHrs.filter((u) => u.enabled).length} hint={siteHrs.length ? siteHrs.filter((u) => u.enabled).map((u) => u.name).join(', ') : 'No Site HR login yet'} color={siteHrs.some((u) => u.enabled) ? undefined : 'orange'} />
        <Kpi icon={IconClockHour4} label="Active shifts" value={activeShifts.length} hint={activeShifts.map((s) => s.name).join(', ') || 'No shifts yet'} color={activeShifts.length ? undefined : 'orange'} onClick={() => setTab('shifts')} />
        <Kpi icon={IconFingerprint} label="Biometric machines" value={devices.filter((d) => d.active).length} hint={devices.length ? devices.map((d) => d.name).join(', ') : 'None installed'} color={devices.some((d) => d.active) ? undefined : 'orange'} onClick={() => setTab('devices')} />
        <Kpi
          icon={docAlerts ? IconAlertTriangle : IconFileText}
          label="Documents"
          value={documents.total}
          hint={docAlerts ? [documents.expired && `${documents.expired} expired`, documents.expiring && `${documents.expiring} expiring soon`].filter(Boolean).join(' · ') : 'All in date'}
          color={documents.expired ? 'red' : documents.expiring ? 'orange' : undefined}
          onClick={() => setTab('documents')}
        />
      </SimpleGrid>

      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="overview" leftSection={<IconLayoutDashboard size={16} />}>Overview</Tabs.Tab>
          <Tabs.Tab value="employees" leftSection={<IconUsers size={16} />}>Employees <Badge size="xs" variant="light" ml={4}>{employees.working}</Badge></Tabs.Tab>
          <Tabs.Tab value="shifts" leftSection={<IconClockHour4 size={16} />}>Shifts <Badge size="xs" variant="light" ml={4}>{activeShifts.length}</Badge></Tabs.Tab>
          <Tabs.Tab value="devices" leftSection={<IconFingerprint size={16} />}>Biometric devices <Badge size="xs" variant="light" ml={4}>{devices.filter((d) => d.active).length}</Badge></Tabs.Tab>
          <Tabs.Tab value="documents" leftSection={<IconFileText size={16} />}>
            Documents <Badge size="xs" variant="light" color={documents.expired ? 'red' : documents.expiring ? 'orange' : undefined} ml={4}>{documents.total}</Badge>
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="overview"><OverviewTab data={q.data} /></Tabs.Panel>
        <Tabs.Panel value="employees"><EmployeesTab site={site} shifts={shifts} counts={employees} /></Tabs.Panel>
        <Tabs.Panel value="shifts"><ShiftsTab canEdit={can('site.manage')} site={site.code} /></Tabs.Panel>
        <Tabs.Panel value="devices"><DevicesTab canEdit={can('site.manage')} site={site.code} onChanged={() => void qc.invalidateQueries({ queryKey: ['site-overview', site.code] })} /></Tabs.Panel>
        <Tabs.Panel value="documents"><DocumentsTab site={site} canEdit={can('site.docs')} /></Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

function Kpi({ icon: Icon, label, value, hint, color, onClick }: { icon: typeof IconUsers; label: string; value: number; hint: string; color?: string; onClick?: () => void }) {
  return (
    <Card withBorder padding="sm" onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined}>
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <ThemeIcon variant="light" color={color} size="lg"><Icon size={20} /></ThemeIcon>
        <div style={{ minWidth: 0 }}>
          <Text size="xs" c="dimmed">{label}</Text>
          <Text fw={700} fz={22} lh={1.2}>{value}</Text>
          <Text size="xs" c={color ?? 'dimmed'} lineClamp={1} title={hint}>{hint}</Text>
        </div>
      </Group>
    </Card>
  );
}

type TablerIcon = typeof IconUsers;

/** Overview card: icon + title + count in the header, rows separated by dividers. */
function Section({ icon: Icon, title, count, color, children }: { icon: TablerIcon; title: string; count?: number; color?: string; children: React.ReactNode }) {
  return (
    <Card withBorder>
      <Group justify="space-between" mb="sm" pb="sm" wrap="nowrap" style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
        <Group gap="sm" wrap="nowrap">
          <ThemeIcon variant="light" color={color} size="md" radius="md"><Icon size={16} /></ThemeIcon>
          <Text fw={600}>{title}</Text>
        </Group>
        {count !== undefined && <Badge variant="light" color="gray" size="lg">{count}</Badge>}
      </Group>
      {children}
    </Card>
  );
}

const MAX_VISIBLE_TILES = 3;

/**
 * Each row sits on its own tinted tile so it stands apart from the card.
 * More than 3 tiles: the list keeps the height of the first 3 and scrolls inside the card.
 */
function ItemList({ children }: { children: React.ReactNode[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [maxHeight, setMaxHeight] = useState<number>();
  const scrolls = children.length > MAX_VISIBLE_TILES;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !scrolls) return setMaxHeight(undefined);
    const measure = () => {
      const last = el.children[MAX_VISIBLE_TILES - 1] as HTMLElement | undefined;
      if (last) setMaxHeight(last.offsetTop + last.offsetHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrolls, children.length]);
  return (
    <>
    <div
      ref={ref}
      className={scrolls ? 've-tile-scroll' : undefined}
      style={{ display: 'flex', flexDirection: 'column', gap: 'var(--mantine-spacing-xs)', maxHeight, overflowY: scrolls ? 'auto' : undefined, position: 'relative' }}
    >
      {children.map((c, i) => (
        <Paper key={i} className="ve-tile" radius="md" p="sm" style={{ flexShrink: 0 }}>
          {c}
        </Paper>
      ))}
    </div>
    {scrolls && (
      <Text size="xs" c="dimmed" ta="center" mt={6}>
        Showing {MAX_VISIBLE_TILES} of {children.length} · scroll for more
      </Text>
    )}
    </>
  );
}

/** One line item: leading icon/avatar, title, detail lines with small icons, optional badge on the right. */
function Item({ leading, title, lines, right, dim }: {
  leading: React.ReactNode;
  title: React.ReactNode;
  lines: { icon: TablerIcon; content: React.ReactNode }[];
  right?: React.ReactNode;
  dim?: boolean;
}) {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start" opacity={dim ? 0.6 : 1}>
        {leading}
        <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
          <Group justify="space-between" gap="xs" wrap="wrap">
            <Text size="sm" fw={600} lh={1.3} component="div">{title}</Text>
            {right}
          </Group>
          {lines.map(({ icon: Icon, content }, i) => (
            <Group key={i} gap={6} wrap="nowrap" align="flex-start">
              <Icon size={14} color="var(--mantine-color-dimmed)" style={{ flexShrink: 0, marginTop: 2 }} />
              <Text size="xs" c="dimmed" component="div" style={{ minWidth: 0 }}>{content}</Text>
            </Group>
          ))}
        </Stack>
    </Group>
  );
}

const Lead = ({ icon: Icon, color }: { icon: TablerIcon; color?: string }) => (
  <ThemeIcon variant="light" color={color} size={40} radius="xl"><Icon size={20} /></ThemeIcon>
);

const isNightShift = (s: Shift, today: string) => s.tags.some((t) => /night/i.test(t)) || Boolean(timingOn(s, today)?.overnight);

function OverviewTab({ data }: { data: Overview }) {
  const { site, siteHrs, shifts, devices, employees, today } = data;
  const companies = useCompanies().data;
  const active = shifts.filter((s) => s.active);
  const registrations = (Object.entries(employees.byStatus) as [EmployeeStatus, number][]).filter(([, n]) => n);
  return (
    <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md" style={{ alignItems: 'start' }}>
      <Section icon={IconBuildingFactory2} title="Site details">
        <Table verticalSpacing={6} fz="sm">
          <Table.Tbody>
            <Row label="Code">{site.code}</Row>
            <Row label={siteCompanies(site).length > 1 ? 'Companies' : 'Company'}>
              <Stack gap={2}>
                {siteCompanies(site).map((c, i) => (
                  <Text key={c} size="sm">
                    {companyName(companies, c)} ({c}){i === 0 && siteCompanies(site).length > 1 ? <Text span size="xs" c="dimmed"> · main</Text> : null}
                  </Text>
                ))}
              </Stack>
            </Row>
            <Row label="Type">{SITE_TYPE_LABELS[site.type]}</Row>
            <Row label="Location">{[site.city, site.state].filter(Boolean).join(', ') || '—'}</Row>
            <Row label="Address">{site.address || '—'}</Row>
            <Row label="Registrations">
              {registrations.map(([st, n]) => `${STATUS_LABELS[st]} ${n}`).join(' · ') || 'None yet'}
            </Row>
          </Table.Tbody>
        </Table>
      </Section>

      <Section icon={IconUserCheck} title="Site HR" count={siteHrs.length} color={siteHrs.some((u) => u.enabled) ? undefined : 'orange'}>
        {siteHrs.length === 0 ? (
          <Text size="sm" c="dimmed">No Site HR login is linked to {site.code}. Add one under Users &amp; roles and tick this site.</Text>
        ) : (
          <ItemList>
            {siteHrs.map((u) => (
              <Item
                key={u.sub}
                dim={!u.enabled}
                leading={<Avatar name={u.name} color="initials" radius="xl" size={40} />}
                title={u.name}
                lines={[
                  { icon: IconMail, content: <Anchor href={`mailto:${u.email}`} size="xs" style={{ overflowWrap: 'anywhere' }}>{u.email}</Anchor> },
                  { icon: IconPhone, content: u.phone ? <Anchor href={`tel:+91${u.phone}`} size="xs">{formatPhone(u.phone)}</Anchor> : 'No mobile number' },
                ]}
                right={
                  <Badge size="sm" variant="light" color={!u.enabled ? 'gray' : u.status === 'FORCE_CHANGE_PASSWORD' ? 'orange' : 'green'}>
                    {!u.enabled ? 'Disabled' : u.status === 'FORCE_CHANGE_PASSWORD' ? 'Not signed in yet' : 'Active'}
                  </Badge>
                }
              />
            ))}
          </ItemList>
        )}
      </Section>

      <Section icon={IconClockHour4} title="Active shifts" count={active.length} color={active.length ? undefined : 'orange'}>
        {active.length === 0 ? (
          <Text size="sm" c="dimmed">No shifts yet. Add them on the Shifts tab.</Text>
        ) : (
          <ItemList>
            {active.map((s) => {
              const night = isNightShift(s, today);
              return (
                <Item
                  key={s.id}
                  leading={<Lead icon={night ? IconMoon : IconSun} color={night ? 'indigo' : 'yellow'} />}
                  title={s.name}
                  lines={[
                    { icon: IconCalendarTime, content: shiftSummary(s) },
                    ...(s.tags.length ? [{ icon: IconTag, content: <Group gap={4}>{s.tags.map((t) => <Badge key={t} size="xs" variant="light">{t}</Badge>)}</Group> }] : []),
                  ]}
                />
              );
            })}
          </ItemList>
        )}
      </Section>

      <Section icon={IconFingerprint} title="Biometric machines" count={devices.length}>
        {devices.length === 0 ? (
          <Text size="sm" c="dimmed">No machine is registered at this site.</Text>
        ) : (
          <ItemList>
            {devices.map((d) => (
              <Item
                key={d.serial}
                dim={!d.active}
                leading={<Lead icon={IconFingerprint} color={d.active ? 'teal' : 'gray'} />}
                title={d.name}
                lines={[
                  { icon: IconBarcode, content: d.serial },
                  ...(d.vendor ? [{ icon: IconCpu, content: d.vendor }] : []),
                ]}
                right={<Badge size="sm" variant="light" color={d.active ? 'green' : 'gray'}>{d.active ? 'Active' : 'Inactive'}</Badge>}
              />
            ))}
          </ItemList>
        )}
      </Section>
    </SimpleGrid>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <Table.Tr>
    <Table.Td w={130} c="dimmed">{label}</Table.Td>
    <Table.Td>{children}</Table.Td>
  </Table.Tr>
);

const VIEW_STATUSES = { working: 'APPROVED,ACTIVE', progress: 'DRAFT,PENDING_APPROVAL,REJECTED', exited: 'EXITED' } as const;

function EmployeesTab({ site, shifts, counts }: { site: Site; shifts: Shift[]; counts: Overview['employees'] }) {
  const [view, setView] = useState<keyof typeof VIEW_STATUSES>('working');
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search, 250);
  const paging = usePaging('site-employees', [view, q, site.code]);
  const list = useEmployees({ site: site.code, statuses: VIEW_STATUSES[view], q, sort: 'name', ...paging.query });
  const { designation, contractorName } = useLookups();
  const shiftName = (id: string) => shifts.find((s) => s.id === id)?.name ?? '—';
  const groups = { working: counts.working, progress: counts.inProgress, exited: counts.exited };
  const rows = list.data?.items ?? [];

  return (
    <Card withBorder padding={0}>
      <Group justify="space-between" p="sm" wrap="wrap">
        <SegmentedControl
          size="xs"
          value={view}
          onChange={(v) => setView(v as typeof view)}
          data={[
            { value: 'working', label: `Working (${groups.working})` },
            { value: 'progress', label: `Registration in progress (${groups.progress})` },
            { value: 'exited', label: `Exited (${groups.exited})` },
          ]}
        />
        <TextInput size="xs" placeholder="Search name, GP number or mobile" value={search} onChange={(e) => setSearch(e.currentTarget.value)} w={260} />
      </Group>
      {list.isLoading ? (
        <Center h={160}><Loader /></Center>
      ) : rows.length === 0 ? (
        <Text size="sm" c="dimmed" p="md">{search ? 'No one matches.' : view === 'working' ? 'No approved employees at this site yet.' : 'None.'}</Text>
      ) : (
        <Table.ScrollContainer minWidth={800}>
          <Table highlightOnHover verticalSpacing={8} fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Employee</Table.Th>
                <Table.Th>GP number</Table.Th>
                <Table.Th>Shift</Table.Th>
                <Table.Th>Designation</Table.Th>
                <Table.Th>Contractor</Table.Th>
                <Table.Th>Joined</Table.Th>
                <Table.Th>Status</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((e: EmployeeSummary) => (
                <Table.Tr key={e.id}>
                  <Table.Td>
                    <Group gap="sm" wrap="nowrap">
                      <EmployeeAvatar employee={e} size={34} />
                      <div>
                        <Anchor component={Link} to={`/employees/${e.id}`} fw={500} size="sm">{e.name || '(no name yet)'}</Anchor>
                        <Text size="xs" c="dimmed">{e.mobile}</Text>
                      </div>
                    </Group>
                  </Table.Td>
                  <Table.Td>{e.uin || '—'}</Table.Td>
                  <Table.Td>{e.shiftId ? shiftName(e.shiftId) : '—'}</Table.Td>
                  <Table.Td>{designation(e.designationId)?.name ?? '—'}</Table.Td>
                  <Table.Td>{contractorName(e.contractorId)}</Table.Td>
                  <Table.Td>{fmtDate(e.doj)}</Table.Td>
                  <Table.Td><StatusBadge status={e.status} /></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <TablePager paging={paging} data={list.data} noun="employees" />
    </Card>
  );
}

// ---------------- documents ----------------

/** A site's own papers – the shared documents list (components/DocumentsPanel.tsx). */
function DocumentsTab({ site, canEdit }: { site: Site; canEdit: boolean }) {
  const qc = useQueryClient();
  return (
    <DocumentsPanel
      base={`/sites/${encodeURIComponent(site.code)}/documents`}
      queryKey={['site-docs', site.code]}
      pagingKey="site-documents"
      types={SITE_DOC_TYPES}
      canEdit={canEdit}
      intro="Work orders, client agreements, labour licences, insurance and other papers for this site."
      empty={`No documents yet.${canEdit ? ' Add the work order, CLRA licence or insurance so they are kept with the site.' : ''}`}
      numberHint="Licence, PO or policy number"
      titlePlaceholder="e.g. Work order 2026-27"
      mimeTypes={SITE_DOC_MIME_TYPES}
      maxBytes={SITE_DOC_MAX_BYTES}
      addTitle="Add site document"
      owner={site.code}
      onChanged={() => void qc.invalidateQueries({ queryKey: ['site-overview', site.code] })}
    />
  );
}
