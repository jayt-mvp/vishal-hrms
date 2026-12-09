import { Badge, Table, Text } from '@mantine/core';
import { periodRecorded, type Employee } from '@hrms/shared';
import { fmtDate, useLookups } from './data.ts';

/**
 * Work history (05 Dec 2026): every period this person worked with the group, oldest first – GP
 * number, from / to, company and site, designation, contractor and the reason for leaving. Finished
 * periods are written when the employee is marked Exited (names as they were then); the period
 * running now (or a rejoin being set up) comes from the record itself. Not the activity log, which
 * lists every change.
 */
export function WorkHistory({ e }: { e: Employee }) {
  const l = useLookups();
  const done = e.previousService ?? [];
  // the record's own period – unless it is already a finished entry (exited after 05 Dec 2026)
  const own = e.doj && !periodRecorded(e) ? e : null;
  if (!done.length && !own) return <Text size="sm" c="dimmed">No work history yet – it starts once the employee has a joining date.</Text>;
  const ownTo = !own
    ? ''
    : e.status === 'EXITED' && e.exit
      ? fmtDate(e.exit.date)
      : e.exit
        ? `Leaving ${fmtDate(e.exit.date)}`
        : '';
  const ownState = !own ? null : e.rejoin ? (
    <Badge size="xs" color="grape" variant="light">Rejoining</Badge>
  ) : e.status === 'EXITED' ? (
    e.exit?.reason ?? ''
  ) : e.status === 'APPROVED' || e.status === 'ACTIVE' ? (
    <Badge size="xs" color="green" variant="light">Working now</Badge>
  ) : (
    <Badge size="xs" color="gray" variant="light">Not approved yet</Badge>
  );
  return (
    <Table.ScrollContainer minWidth={760}>
      <Table verticalSpacing="xs" fz="sm" striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={36}>#</Table.Th>
            <Table.Th>GP number</Table.Th>
            <Table.Th>From</Table.Th>
            <Table.Th>To</Table.Th>
            <Table.Th>Company · site</Table.Th>
            <Table.Th>Designation</Table.Th>
            <Table.Th>Contractor</Table.Th>
            <Table.Th>Reason for leaving</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {done.map((p, i) => (
            <Table.Tr key={`${p.doj}-${p.exitDate}`}>
              <Table.Td>{i + 1}</Table.Td>
              <Table.Td ff="monospace">{p.uin || e.uin || '—'}</Table.Td>
              <Table.Td>{fmtDate(p.doj)}</Table.Td>
              <Table.Td>{fmtDate(p.exitDate)}</Table.Td>
              <Table.Td>{[p.company, p.siteCode].filter(Boolean).join(' · ') || '—'}</Table.Td>
              <Table.Td>{p.designation || (p.designationId ? l.designation(p.designationId)?.name : '') || '—'}</Table.Td>
              <Table.Td>{p.contractorId === undefined ? '—' : p.contractor || (p.contractorId ? l.contractorName(p.contractorId) : 'Direct')}</Table.Td>
              <Table.Td>{p.reason || '—'}</Table.Td>
            </Table.Tr>
          ))}
          {own && (
            <Table.Tr>
              <Table.Td>{done.length + 1}</Table.Td>
              <Table.Td ff="monospace">{e.uin || '—'}</Table.Td>
              <Table.Td>{fmtDate(e.doj)}</Table.Td>
              <Table.Td>{ownTo || '—'}</Table.Td>
              <Table.Td>{[e.company, e.siteCode].filter(Boolean).join(' · ') || '—'}</Table.Td>
              <Table.Td>{l.designation(e.designationId)?.name ?? '—'}</Table.Td>
              <Table.Td>{e.contractorId ? l.contractorName(e.contractorId) : 'Direct'}</Table.Td>
              <Table.Td>{ownState}</Table.Td>
            </Table.Tr>
          )}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}
