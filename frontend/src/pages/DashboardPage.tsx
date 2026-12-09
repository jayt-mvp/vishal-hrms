import { Badge, Card, Group, SimpleGrid, Stack, Table, Text, ThemeIcon, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconCircleCheck, IconCircleX, IconClock, IconUsers, IconUserCheck, IconCalendarStats } from '@tabler/icons-react';
import { Link } from 'react-router';
import { ROLE_LABELS, seesDrafts, type EmployeeStatus } from '@hrms/shared';
import { useAuth } from '../auth/useAuth.ts';
import { api } from '../lib/api.ts';
import { ALL_NAV_ITEMS } from '../lib/nav.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { TablePager, useLocalPage, usePaging } from '../components/TablePager.tsx';

interface Dashboard {
  total: number;
  byStatus: Record<EmployeeStatus, number>;
  registeredToday: number;
  bySite: { siteCode: string; working: number; pending: number; rejected: number }[];
}

export function DashboardPage() {
  const { me, can } = useAuth();
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<{ ok: boolean; time: string }>('/health') });
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard'), enabled: can('employee.view') });
  const sitePaging = usePaging('dashboard-sites');
  const sitePage = useLocalPage(dash.data?.bySite ?? [], sitePaging);
  if (!me) return null;
  const d = dash.data;
  const n = (v: number | undefined) => (d ? (v ?? 0).toLocaleString('en-IN') : '—');
  const KPIS = [
    { label: 'Total registered', icon: IconUsers, tone: 'brand', value: n(d?.total), note: 'Submitted, all statuses', to: '/employees' },
    { label: 'Pending verification', icon: IconClock, tone: 'warm', value: n(d?.byStatus.PENDING_APPROVAL), note: 'Waiting for HO', to: can('kyc.approve') ? '/approvals' : '/employees?status=PENDING_APPROVAL' },
    { label: 'Approved', icon: IconUserCheck, value: n(d ? d.byStatus.APPROVED + d.byStatus.ACTIVE : undefined), note: 'Have a GP number', to: '/employees' },
    { label: 'Rejected', icon: IconCircleX, value: n(d?.byStatus.REJECTED), note: 'Waiting for Site HR to fix', to: '/employees?status=REJECTED' },
    // drafts are Site HR's work in progress: the tile is for Site HR only
    ...(seesDrafts(me.roles) ? [{ label: 'Registered today', icon: IconCalendarStats, value: n(d?.registeredToday), note: 'New drafts started today', to: '/employees?status=DRAFT' }] : []),
  ];
  const mine = ALL_NAV_ITEMS.filter((i) => i.path !== '/' && (!i.permission || (Array.isArray(i.permission) ? i.permission.some(can) : can(i.permission))));

  return (
    <>
      <PageHeader
        title={`Welcome, ${me.name.split(' ')[0]}`}
        subtitle={`${me.roles.map((r) => ROLE_LABELS[r]).join(', ')} · ${me.allSites ? 'All sites' : `Sites: ${me.sites.join(', ')}`}`}
        actions={
          <Badge size="lg" variant="light" color={health.data?.ok ? 'teal' : health.isError ? 'red' : 'gray'} leftSection={<IconCircleCheck size={14} />}>
            API {health.data?.ok ? 'online' : health.isError ? 'unreachable' : '…'}
          </Badge>
        }
      />

      <SimpleGrid cols={{ base: 2, md: 3, xl: KPIS.length }} spacing={{ base: "sm", sm: "md" }} mb="xl">
        {KPIS.map((k) => (
          <Card key={k.label} className="ve-kpi" data-tone={k.tone} p="md" component={Link} to={k.to} style={{ textDecoration: 'none' }}>
            <Group gap={8} wrap="nowrap" c="dimmed">
              <k.icon size={20} stroke={1.5} />
              <Text size="sm">{k.label}</Text>
            </Group>
            <Text fz={30} fw={600} mt={4} lh={1.3}>{k.value}</Text>
            <Text size="xs" c="dimmed">{k.note}</Text>
          </Card>
        ))}
      </SimpleGrid>

      {d && d.bySite.length > 0 && (
        <Card p={0} mb="xl">
          <Group px="lg" pt="md" pb="xs" justify="space-between">
            <div>
              <Text fw={600}>Site-wise workforce</Text>
              <Text size="xs" c="dimmed">Approved employees per site, with registrations still in progress</Text>
            </div>
          </Group>
          <Table.ScrollContainer minWidth={520}>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr><Table.Th>Site</Table.Th><Table.Th ta="right">Working</Table.Th><Table.Th ta="right">Pending</Table.Th><Table.Th ta="right">Rejected</Table.Th></Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {sitePage.items.map((s) => (
                  <Table.Tr key={s.siteCode}>
                    <Table.Td><Text size="sm" fw={500}>{s.siteCode}</Text></Table.Td>
                    <Table.Td ta="right"><Text size="sm" fw={600}>{s.working}</Text></Table.Td>
                    <Table.Td ta="right"><Text size="sm" c={s.pending ? 'blue' : 'dimmed'}>{s.pending}</Text></Table.Td>
                    <Table.Td ta="right"><Text size="sm" c={s.rejected ? 'red' : 'dimmed'}>{s.rejected}</Text></Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <TablePager paging={sitePaging} data={sitePage} noun="sites" />
        </Card>
      )}

      <Title order={4} mb="sm">What you can do</Title>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
        {mine.map((i) => (
          <Card key={i.path} component={Link} to={i.path} style={{ textDecoration: 'none' }}>
            <Stack gap={6}>
              <Group justify="space-between" wrap="nowrap">
                <Group gap="xs" wrap="nowrap">
                  <ThemeIcon variant="light"><i.icon size={18} /></ThemeIcon>
                  <Text fw={600}>{i.label}</Text>
                </Group>
                {i.phase ? <Badge variant="light" color="gray">{i.phase}</Badge> : <Badge variant="light" color="teal">Ready</Badge>}
              </Group>
              <Text size="sm" c="dimmed">{i.description}</Text>
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
    </>
  );
}
