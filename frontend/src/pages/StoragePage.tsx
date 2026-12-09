import { useMemo, useState } from 'react';
import { Alert, Anchor, Badge, Breadcrumbs, Button, Card, Center, Group, Loader, Modal, Stack, Table, Text, TextInput } from '@mantine/core';
import { IconFile, IconFileTypePdf, IconFolder, IconPhoto, IconRefresh, IconSearch } from '@tabler/icons-react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { fetchAuthSession } from 'aws-amplify/auth';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { fromCognitoIdentityPool } from '@aws-sdk/credential-provider-cognito-identity';
import { PageHeader } from '../components/PageHeader.tsx';
import { RotatableImage } from '../components/RotatableImage.tsx';
import { OpenInNewTab, PdfView } from '../components/OpenInNewTab.tsx';
import { AUTH_MODE, storageConfig, type StorageConfig } from '../auth/session.ts';
import { fmtDateTime } from '../employees/data.ts';

/**
 * Storage (08 Dec 2026): the Super Admin browses the documents bucket directly, read only.
 * AWS keys come from the Cognito identity pool, which hands them out only to the SUPER_ADMIN
 * group (infra/lib/hrms-stack.ts). Files open through a short-lived signed link.
 *
 * Folders: employees/<employee id>/<document>/… (KYC), employees/<id>/other/… (other papers),
 * sites/<site code>/… (site documents).
 */

const kb = (n = 0) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const isImage = (k: string) => /\.(jpe?g|png)$/i.test(k);
const isPdf = (k: string) => /\.pdf$/i.test(k);

function useS3(cfg: StorageConfig | null) {
  return useMemo(() => {
    if (!cfg) return null;
    return new S3Client({
      region: cfg.region,
      credentials: fromCognitoIdentityPool({
        clientConfig: { region: cfg.region },
        identityPoolId: cfg.identityPoolId,
        logins: {
          // a fresh ID token each time the keys are renewed
          [`cognito-idp.${cfg.region}.amazonaws.com/${cfg.userPoolId}`]: async () => {
            const t = (await fetchAuthSession()).tokens?.idToken?.toString();
            if (!t) throw new Error('Not signed in');
            return t;
          },
        },
      }),
    });
  }, [cfg]);
}

export default function StoragePage() {
  const cfg = storageConfig();
  const s3 = useS3(cfg);
  const [prefix, setPrefix] = useState('');
  const [filter, setFilter] = useState('');
  const [opened, setOpened] = useState<string | null>(null);

  const list = useInfiniteQuery({
    queryKey: ['s3-list', cfg?.docsBucket, prefix],
    enabled: Boolean(s3),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      s3!.send(new ListObjectsV2Command({ Bucket: cfg!.docsBucket, Prefix: prefix, Delimiter: '/', MaxKeys: 500, ContinuationToken: pageParam })),
    getNextPageParam: (last) => (last.IsTruncated ? last.NextContinuationToken : undefined),
  });

  if (AUTH_MODE !== 'cognito') return <Shell><Alert color="orange" maw={640}>The Storage page needs Cognito sign-in (AUTH_MODE=cognito) – the AWS keys come from your Cognito login.</Alert></Shell>;
  if (!cfg) {
    return (
      <Shell>
        <Alert color="orange" maw={720} title="Storage is not configured">
          Set VITE_COGNITO_IDENTITY_POOL_ID and VITE_DOCS_BUCKET in .env (the IdentityPoolId and DocsBucketName outputs of the main stack). The deployed site reads them from /config.json.
        </Alert>
      </Shell>
    );
  }

  const pages = list.data?.pages ?? [];
  const q = filter.trim().toLowerCase();
  const folders = pages.flatMap((p) => p.CommonPrefixes ?? []).map((p) => p.Prefix!).filter((p) => !q || p.toLowerCase().includes(q));
  const files = pages.flatMap((p) => p.Contents ?? []).filter((o) => o.Key !== prefix && (!q || o.Key!.toLowerCase().includes(q)));
  const parts = prefix.split('/').filter(Boolean);
  // inside employees/<id>/ or sites/<code>/: a link to that record in the app
  const record = parts[0] === 'employees' && parts[1] ? { to: `/employees/${parts[1]}`, label: 'Open the employee' } : parts[0] === 'sites' && parts[1] ? { to: `/admin/sites/${parts[1]}`, label: 'Open the site' } : null;
  const go = (p: string) => {
    setFilter('');
    setPrefix(p);
  };

  return (
    <Shell bucket={cfg.docsBucket}>
      <Card>
        <Group justify="space-between" mb="sm" wrap="wrap" gap="sm">
          <Breadcrumbs separator="/" separatorMargin={4}>
            <Anchor component="button" size="sm" fw={prefix ? 400 : 600} onClick={() => go('')}>{cfg.docsBucket}</Anchor>
            {parts.map((p, i) => (
              <Anchor key={i} component="button" size="sm" fw={i === parts.length - 1 ? 600 : 400} onClick={() => go(parts.slice(0, i + 1).join('/') + '/')}>{p}</Anchor>
            ))}
          </Breadcrumbs>
          <Group gap="xs">
            {record && <Button size="xs" variant="light" component={Link} to={record.to}>{record.label}</Button>}
            <TextInput size="xs" placeholder="Filter this folder" leftSection={<IconSearch size={14} />} value={filter} onChange={(e) => setFilter(e.currentTarget.value)} w={200} />
            <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} loading={list.isFetching && !list.isFetchingNextPage} onClick={() => void list.refetch()}>Refresh</Button>
          </Group>
        </Group>

        {list.isLoading ? (
          <Center h={160}><Loader /></Center>
        ) : list.isError ? (
          <Alert color="red" title="Could not read the bucket">
            {(list.error as Error).message}. Only Super Admin logins get access – sign out and in again if your role was just changed.
          </Alert>
        ) : !folders.length && !files.length ? (
          <Text size="sm" c="dimmed" py="lg" ta="center">{q ? 'Nothing matches the filter.' : 'This folder is empty.'}</Text>
        ) : (
          <Table highlightOnHover verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th w={110}>Size</Table.Th>
                <Table.Th w={190}>Last changed</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {folders.map((f) => (
                <Table.Tr key={f} style={{ cursor: 'pointer' }} onClick={() => go(f)}>
                  <Table.Td><Group gap={8} wrap="nowrap"><IconFolder size={18} color="var(--mantine-color-yellow-7)" /><Text size="sm" fw={500}>{f.slice(prefix.length)}</Text></Group></Table.Td>
                  <Table.Td><Text size="sm" c="dimmed">—</Text></Table.Td>
                  <Table.Td><Text size="sm" c="dimmed">—</Text></Table.Td>
                </Table.Tr>
              ))}
              {files.map((o) => (
                <Table.Tr key={o.Key} style={{ cursor: 'pointer' }} onClick={() => setOpened(o.Key!)}>
                  <Table.Td>
                    <Group gap={8} wrap="nowrap">
                      {isPdf(o.Key!) ? <IconFileTypePdf size={18} color="var(--mantine-color-red-6)" /> : isImage(o.Key!) ? <IconPhoto size={18} color="var(--mantine-color-brand-6)" /> : <IconFile size={18} />}
                      <Text size="sm">{o.Key!.slice(prefix.length)}</Text>
                    </Group>
                  </Table.Td>
                  <Table.Td><Text size="sm">{kb(o.Size)}</Text></Table.Td>
                  <Table.Td><Text size="sm">{o.LastModified ? fmtDateTime(o.LastModified.toISOString()) : '—'}</Text></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        {list.hasNextPage && (
          <Center mt="sm"><Button size="xs" variant="default" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Load more</Button></Center>
        )}
      </Card>

      <Modal opened={opened !== null} onClose={() => setOpened(null)} title={opened?.split('/').pop()} size="xl">
        {opened && s3 && <FileView s3={s3} bucket={cfg.docsBucket} objectKey={opened} />}
      </Modal>
    </Shell>
  );
}

function Shell({ children, bucket }: { children: React.ReactNode; bucket?: string }) {
  return (
    <>
      <PageHeader
        title="Storage"
        subtitle="The documents bucket in S3, read only – folders are employees/<employee id>/… and sites/<site code>/…"
        actions={bucket && <Badge size="lg" variant="light" color="gray">s3://{bucket}</Badge>}
      />
      <Stack>{children}</Stack>
    </>
  );
}

/** One file through a 5-minute signed link (signed with the Super Admin's identity pool keys). */
function FileView({ s3, bucket, objectKey }: { s3: S3Client; bucket: string; objectKey: string }) {
  const q = useQuery({
    queryKey: ['s3-url', bucket, objectKey],
    queryFn: () => getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: objectKey }), { expiresIn: 300 }),
    staleTime: 60_000,
  });
  if (q.isLoading) return <Center h={300}><Loader /></Center>;
  if (q.isError || !q.data) return <Alert color="red">{(q.error as Error)?.message ?? 'Could not open the file'}</Alert>;
  return (
    <Stack gap="xs">
      <Text size="xs" c="dimmed">{objectKey}</Text>
      {isImage(objectKey) ? (
        <RotatableImage url={q.data} alt={objectKey} />
      ) : isPdf(objectKey) ? (
        <PdfView url={q.data} title={objectKey} />
      ) : (
        <Group justify="space-between">
          <Text size="sm">No preview for this file type.</Text>
          <OpenInNewTab url={q.data} />
        </Group>
      )}
    </Stack>
  );
}
