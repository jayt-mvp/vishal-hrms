import { useState } from 'react';
import { Alert, Badge, Card, Code, Group, Loader, Table, Text, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconSearch } from '@tabler/icons-react';
import { DatePickerInput } from '@mantine/dates';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { istTime, type Page } from '@hrms/shared';
import { api } from '../lib/api.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { TablePager, usePaging } from '../components/TablePager.tsx';

interface AuditRow {
  id: string;
  at: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actor: { name: string; roles: string[]; ip?: string };
}

export function AuditPage() {
  const [date, setDate] = useState<string | null>(dayjs().format('YYYY-MM-DD'));
  const [search, setSearch] = useState('');
  const [text] = useDebouncedValue(search.trim(), 250);
  const paging = usePaging('audit', [date, text]);
  const q = useQuery({
    queryKey: ['audit', date, text, paging.query],
    queryFn: () => api<Page<AuditRow> & { truncated: boolean }>('/audit', { query: { date: date ?? undefined, q: text || undefined, ...paging.query } }),
    placeholderData: keepPreviousData,
  });
  const rows = q.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Audit trail"
        subtitle="Every create, edit, approval, rejection, sync and payroll action is recorded here"
        actions={
          <Group gap="sm" align="flex-end">
            <TextInput label="Search" placeholder="Action, record, person" leftSection={<IconSearch size={16} />} value={search} onChange={(e) => setSearch(e.currentTarget.value)} w={220} />
            <DatePickerInput label="Date" value={date} onChange={setDate} valueFormat="DD MMM YYYY" maxDate={new Date()} w={180} />
          </Group>
        }
      />
      {q.isError && <Alert color="red" mb="md">{(q.error as Error).message}</Alert>}
      <Card p={0}>
        <Table.ScrollContainer minWidth={760}>
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Time (IST)</Table.Th>
                <Table.Th>Action</Table.Th>
                <Table.Th>Record</Table.Th>
                <Table.Th>Summary</Table.Th>
                <Table.Th>By</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>{istTime(new Date(r.at))}</Table.Td>
                  <Table.Td><Badge variant="light" style={{ textTransform: 'none' }}>{r.action}</Badge></Table.Td>
                  <Table.Td><Code>{r.entityType}:{r.entityId}</Code></Table.Td>
                  <Table.Td>{r.summary}</Table.Td>
                  <Table.Td>{r.actor.name}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {q.isLoading && <Group justify="center" p="lg"><Loader size="sm" /></Group>}
        {!q.isLoading && rows.length === 0 && <Text c="dimmed" ta="center" p="lg">{text ? 'Nothing matches on this date.' : 'No activity recorded on this date.'}</Text>}
        <TablePager paging={paging} data={q.data} noun="entries" />
        {q.data?.truncated && <Text size="xs" c="dimmed" px="lg" pb="sm">Very busy day – only the latest 5,000 entries are listed.</Text>}
      </Card>
    </>
  );
}
