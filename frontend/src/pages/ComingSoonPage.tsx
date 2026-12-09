import { Badge, Card, Group, Stack, Text, ThemeIcon } from '@mantine/core';
import type { NavItem } from '../lib/nav.tsx';
import { PageHeader } from '../components/PageHeader.tsx';

export function ComingSoonPage({ item }: { item: NavItem }) {
  return (
    <>
      <PageHeader title={item.label} subtitle={item.description} />
      <Card maw={640}>
        <Group wrap="nowrap" align="flex-start">
          <ThemeIcon size={44} variant="light"><item.icon size={24} /></ThemeIcon>
          <Stack gap={4}>
            <Group gap="xs"><Text fw={600}>Planned screen</Text><Badge variant="light">{item.phase}</Badge></Group>
            <Text size="sm" c="dimmed">
              The menu entry and access rule are in place. The screen itself is built in {item.phase} of plan.md.
            </Text>
          </Stack>
        </Group>
      </Card>
    </>
  );
}
