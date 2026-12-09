import { Alert, Badge, Button, Card, Group, Loader, Table, Tabs, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconGitPullRequest, IconShieldCheck, IconUserPlus } from '@tabler/icons-react';
import { Link, useSearchParams } from 'react-router';
import type { Page } from '@hrms/shared';
import { PageHeader } from '../components/PageHeader.tsx';
import { TablePager, usePaging } from '../components/TablePager.tsx';
import { useAuth } from '../auth/useAuth.ts';
import { api } from '../lib/api.ts';
import { ChangeRequestsPage } from '../employees/ChangeRequest.tsx';
import { fmtDateTime, useEmployees, useLookups } from '../employees/data.ts';
import { EmployeeAvatar } from '../components/EmployeeAvatar.tsx';

/**
 * Approvals (05 Dec 2026 – was two menu items, "KYC approvals" and "Change requests"): everything
 * waiting for HO in one place, as two tabs.
 * - New registrations: new employees and rejoins, KYC checked against the documents; approval
 *   issues the GP number (a rejoin keeps its number). HO only (kyc.approve).
 * - Change requests: changes Site HR asked for on approved employees. HO decides; Site HR sees
 *   their own sites' requests and the decisions.
 * ?tab=registrations | changes
 */
export function ApprovalsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const canRegistrations = can('kyc.approve');
  const canChanges = can('employee.change.approve') || can('employee.edit');
  const wanted = params.get('tab');
  const tab = wanted === 'changes' && canChanges ? 'changes' : canRegistrations ? 'registrations' : 'changes';
  // waiting counts for the tab labels
  const regCount = useEmployees({ status: 'PENDING_APPROVAL', page: '1', pageSize: '20' });
  const crCount = useQuery({
    queryKey: ['change-requests', 'PENDING', 'count'],
    queryFn: () => api<Page<unknown>>('/change-requests', { query: { status: 'PENDING', page: '1', pageSize: '20' } }),
    enabled: canChanges,
  });
  const count = (n: number | undefined) => (n ? <Badge size="sm" variant="filled" color="orange" circle={n < 10}>{n}</Badge> : null);
  return (
    <>
      <PageHeader
        title="Approvals"
        subtitle={
          canRegistrations
            ? 'Everything waiting for HO: new registrations and rejoins (approval issues or keeps the GP number), and changes asked for on approved employees'
            : 'Changes you asked for on approved employees and what HO decided'
        }
      />
      <Tabs value={tab} onChange={(v) => setParams(v ? { tab: v } : {}, { replace: true })} keepMounted={false}>
        <Tabs.List mb="md">
          {canRegistrations && (
            <Tabs.Tab value="registrations" leftSection={<IconUserPlus size={16} />} rightSection={count(regCount.data?.total)}>
              New registrations
            </Tabs.Tab>
          )}
          {canChanges && (
            <Tabs.Tab value="changes" leftSection={<IconGitPullRequest size={16} />} rightSection={count(crCount.data?.total)}>
              Change requests
            </Tabs.Tab>
          )}
        </Tabs.List>
        {canRegistrations && (
          <Tabs.Panel value="registrations">
            <RegistrationQueue />
          </Tabs.Panel>
        )}
        {canChanges && (
          <Tabs.Panel value="changes">
            <ChangeRequestsPage embedded />
          </Tabs.Panel>
        )}
      </Tabs>
    </>
  );
}

/** HO Team queue: registrations (new and rejoins) waiting for KYC check and approval, oldest first. */
function RegistrationQueue() {
  const paging = usePaging('approvals');
  const list = useEmployees({ status: 'PENDING_APPROVAL', sort: 'submitted', ...paging.query });
  const l = useLookups();
  const items = list.data?.items ?? [];
  return (
    <>
      {list.isError && <Alert color="red" mb="md">{(list.error as Error).message}</Alert>}
      <Card p={0}>
        <Group px="lg" pt="md" pb="xs" justify="space-between">
          <Group gap="xs"><Text fw={600}>Waiting for approval</Text>{list.data && <Badge variant="light">{list.data.total}</Badge>}</Group>
          <Text size="xs" c="dimmed">Check what Site HR entered against the documents · oldest first</Text>
        </Group>
        <Table.ScrollContainer minWidth={760}>
          <Table verticalSpacing="sm" highlightOnHover>
            <Table.Thead>
              <Table.Tr><Table.Th>Employee</Table.Th><Table.Th>Site</Table.Th><Table.Th>Designation</Table.Th><Table.Th>Submitted</Table.Th><Table.Th w={130} /></Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {list.isLoading && <Table.Tr><Table.Td colSpan={5}><Group justify="center" p="md"><Loader size="sm" /></Group></Table.Td></Table.Tr>}
              {list.data && !items.length && <Table.Tr><Table.Td colSpan={5}><Text ta="center" c="dimmed" p="md">Nothing waiting – all caught up</Text></Table.Td></Table.Tr>}
              {items.map((e) => (
                <Table.Tr key={e.id}>
                  <Table.Td>
                    <Group gap="sm" wrap="nowrap">
                      <EmployeeAvatar employee={e} size={36} />
                      <div>
                        <Text size="sm" fw={500}>{e.name}</Text>
                        <Group gap={4}>
                          {e.submitCount > 1 && <Badge size="xs" color="orange" variant="light">Resubmitted ({e.submitCount})</Badge>}
                          {e.registrationType === 'EXISTING' && <Badge size="xs" variant="light">Existing employee</Badge>}
                          {e.rejoining && <Badge size="xs" color="grape" variant="light">Rejoin · {e.uin}</Badge>}
                        </Group>
                      </div>
                    </Group>
                  </Table.Td>
                  <Table.Td><Text size="sm">{e.siteCode}</Text><Text size="xs" c="dimmed">{e.company}</Text></Table.Td>
                  <Table.Td><Text size="sm">{l.designation(e.designationId)?.name ?? '—'}</Text></Table.Td>
                  <Table.Td><Text size="sm">{fmtDateTime(e.submittedAt)}</Text></Table.Td>
                  <Table.Td><Button size="xs" component={Link} to={`/approvals/${e.id}`} leftSection={<IconShieldCheck size={14} />}>Review</Button></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <TablePager paging={paging} data={list.data} noun="waiting" />
      </Card>
    </>
  );
}
