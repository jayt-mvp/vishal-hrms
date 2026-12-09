import { useState } from 'react';
import { Alert, Badge, Button, Card, Divider, FileButton, Group, List, Modal, ScrollArea, SimpleGrid, Stack, Table, Text, ThemeIcon } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconFileSpreadsheet, IconTableExport, IconUpload } from '@tabler/icons-react';
import {
  SITE_TYPE_LABELS,
  TIMING_TEMPLATE,
  fmtHours,
  formatDays,
  formatSheetDate,
  isOvernight,
  parseTimingTemplate,
  workingMinutes,
  type SiteType,
  type TimingImportRow,
} from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { useMaster } from '../components/MasterCrud.tsx';
import { todayIst } from '../employees/data.ts';
import { readFirstSheet } from './xlsx.ts';
import { downloadBytes } from './xlsxWrite.ts';
import { EXAMPLE_ROWS, buildTemplate, currentRows } from './template.ts';
import { useCompanies } from '../lib/companies.ts';
import { useInvalidateShifts, useShifts } from './data.ts';
import { TablePager, useLocalPage, usePaging } from '../components/TablePager.tsx';

/**
 * Import site timings from the fixed Excel template (shared/shiftImport.ts). Download the blank
 * template or the current timings, fill / edit it, upload, check the preview, import.
 */
export function ImportModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const sites = useMaster('sites');
  const companies = (useCompanies().data ?? []).filter((c) => c.active);
  const shifts = useShifts();
  const invalidate = useInvalidateShifts();
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<TimingImportRow[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const paging = usePaging('timing-import-preview', [rows]);
  const preview = useLocalPage(rows ?? [], paging);

  const reset = () => {
    setRows(null);
    setFileName('');
    setProblems([]);
  };
  const close = () => {
    reset();
    onClose();
  };

  const existing = new Map((sites.data ?? []).map((s) => [s.code, s]));

  async function load(file: File | null) {
    if (!file) return;
    reset();
    try {
      const parsed = parseTimingTemplate(readFirstSheet(await file.arrayBuffer()), companies.map((c) => c.code));
      // new sites need a name and company somewhere in their rows
      const extra: string[] = [];
      for (const code of new Set(parsed.rows.map((r) => r.siteCode))) {
        if (existing.has(code)) continue;
        const mine = parsed.rows.filter((r) => r.siteCode === code);
        if (!mine.some((r) => r.siteName)) extra.push(`Row ${mine[0].line}: ${code} is a new site – fill in Site Name`);
        if (!mine.some((r) => r.company)) extra.push(`Row ${mine[0].line}: ${code} is a new site – fill in Company (${companies.map((c) => c.code).join(', ')})`);
      }
      setFileName(file.name);
      setProblems([...parsed.errors, ...extra]);
      setRows(parsed.rows);
    } catch (e) {
      setProblems([`Could not read the file: ${(e as Error).message}. Save it as .xlsx from the template.`]);
    }
  }

  async function doImport() {
    if (!rows) return;
    setBusy(true);
    try {
      const r = await api<{ sitesCreated: number; shiftsCreated: number; revisionsAdded: number }>('/shifts/import', { method: 'POST', body: { rows } });
      notifications.show({ color: 'green', title: 'Timings imported', message: `${r.sitesCreated} new sites, ${r.shiftsCreated} new shifts, ${r.revisionsAdded} new revisions`, autoClose: 8000 });
      invalidate();
      close();
    } catch (e) {
      const list = e instanceof ApiError ? (e.details as { rows?: string[] } | undefined)?.rows : undefined;
      setProblems(list ?? [(e as Error).message]);
    } finally {
      setBusy(false);
    }
  }

  const blank = () => downloadBytes(buildTemplate(EXAMPLE_ROWS, companies), 'VE HRMS – site timings template.xlsx');
  const current = () => downloadBytes(buildTemplate(currentRows(shifts.data ?? [], sites.data ?? [], todayIst()), companies), `VE HRMS – site timings ${todayIst()}.xlsx`);
  const canImport = rows && rows.length > 0 && problems.length === 0;
  const newSiteCodes = rows ? [...new Set(rows.filter((r) => !existing.has(r.siteCode)).map((r) => r.siteCode))] : [];

  return (
    <Modal opened={opened} onClose={close} title="Import site timings" size={rows ? '95%' : 'xl'}>
      <Stack>
        <Card withBorder bg="var(--mantine-color-gray-0)">
          <Group justify="space-between" wrap="wrap" gap="sm">
            <Group gap="sm" wrap="nowrap">
              <ThemeIcon size="lg" variant="light"><IconFileSpreadsheet size={20} /></ThemeIcon>
              <div>
                <Text fw={600} size="sm">Use the timing template</Text>
                <Text size="xs" c="dimmed">Only this format is accepted. Keep the column names in row 1; the Instructions sheet explains each column.</Text>
              </div>
            </Group>
            <Group gap="xs">
              <Button variant="default" size="xs" leftSection={<IconDownload size={14} />} onClick={blank}>Download template</Button>
              <Button variant="default" size="xs" leftSection={<IconTableExport size={14} />} onClick={current} disabled={!shifts.data?.length}>Download current timings</Button>
            </Group>
          </Group>
        </Card>

        {!rows && (
          <>
            <Table verticalSpacing={4} fz="sm">
              <Table.Thead>
                <Table.Tr><Table.Th w={150}>Column</Table.Th><Table.Th>What to enter</Table.Th><Table.Th w={160}>Example</Table.Th></Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {TIMING_TEMPLATE.map((c) => (
                  <Table.Tr key={c.key}>
                    <Table.Td><Text size="sm" fw={500}>{c.header}{c.required && <Text span c="red"> *</Text>}</Text></Table.Td>
                    <Table.Td><Text size="xs" c="dimmed">{c.help}</Text></Table.Td>
                    <Table.Td><Text size="xs" ff="monospace">{c.example}</Text></Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <Text size="xs" c="dimmed">
              A site with two shifts has one row per shift. Different hours on some days (e.g. a short Saturday): add another row for the same shift and Effective From with
              those days. For the next revision, download the current timings, change them, set a later Effective From and import.
            </Text>
          </>
        )}

        {problems.length > 0 && (
          <Alert color="red" title={rows ? 'Fix these in the file and upload it again – nothing is imported until every row is right' : 'Cannot read this file'}>
            <ScrollArea.Autosize mah={180}>
              <List size="sm">{problems.map((p) => <List.Item key={p}>{p.replace(/^Nothing was imported – fix these first: /, '')}</List.Item>)}</List>
            </ScrollArea.Autosize>
          </Alert>
        )}

        {rows && rows.length > 0 && (
          <>
            <Divider label={`${fileName} · ${rows.length} rows · ${newSiteCodes.length} new sites`} labelPosition="left" />
            <ScrollArea.Autosize mah="50vh">
              <Table verticalSpacing={4} striped stickyHeader miw={1100} fz="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th w={60}>Row</Table.Th>
                    <Table.Th>Site</Table.Th>
                    <Table.Th>Shift</Table.Th>
                    <Table.Th>Days</Table.Th>
                    <Table.Th>Timing</Table.Th>
                    <Table.Th>From</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {preview.items.map((r) => {
                    const site = existing.get(r.siteCode);
                    const d = { in: r.in, out: r.out };
                    return (
                      <Table.Tr key={r.line}>
                        <Table.Td><Text size="xs" c="dimmed">{r.line}</Text></Table.Td>
                        <Table.Td>
                          <Group gap={6}>
                            <Text size="sm" fw={600}>{r.siteCode}</Text>
                            <Badge size="xs" variant="light" color={site ? 'gray' : 'green'}>{site ? 'Existing' : 'New site'}</Badge>
                          </Group>
                          <Text size="xs" c="dimmed">
                            {site ? `${site.name} · ${site.company}` : [r.siteName, r.company, r.siteName ? SITE_TYPE_LABELS[r.siteType as SiteType] : ''].filter(Boolean).join(' · ')}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">{r.shiftName}</Text>
                          <Group gap={4}>{r.tags.map((t) => <Badge key={t} size="xs" variant="light">{t}</Badge>)}</Group>
                        </Table.Td>
                        <Table.Td><Text size="sm">{formatDays(r.days)}</Text></Table.Td>
                        <Table.Td>
                          <Text size="sm">{r.in}–{r.out}</Text>
                          <Group gap={4}>
                            <Text size="xs" c="dimmed">{fmtHours(workingMinutes(d))}{r.breakMinutes ? ` incl. ${r.breakMinutes} min break` : ''}</Text>
                            {isOvernight(d) && <Badge size="xs" color="indigo" variant="light">Next day</Badge>}
                          </Group>
                        </Table.Td>
                        <Table.Td><Text size="sm">{formatSheetDate(r.effectiveFrom)}</Text></Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </ScrollArea.Autosize>
            <TablePager paging={paging} data={preview} />
          </>
        )}

        <SimpleGrid cols={2}>
          <Group>
            <FileButton onChange={(f) => void load(f)} accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
              {(props) => <Button {...props} variant={rows ? 'default' : 'filled'} leftSection={<IconUpload size={16} />}>{rows ? 'Upload again' : 'Upload filled template'}</Button>}
            </FileButton>
          </Group>
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>Cancel</Button>
            {rows && <Button loading={busy} disabled={!canImport} onClick={() => void doImport()}>Import {rows.length} rows</Button>}
          </Group>
        </SimpleGrid>
      </Stack>
    </Modal>
  );
}
