import { Button, Group, Tooltip } from '@mantine/core';
import { IconCircleCheckFilled, IconCircleDashed } from '@tabler/icons-react';
import { DOC_TYPES, type DocType } from '@hrms/shared';

/** short names, so the row fits on one or two lines beside the checklist */
const SHORT: Record<DocType, string> = {
  AADHAAR: 'Aadhaar front',
  AADHAAR_BACK: 'Aadhaar back',
  PAN: 'PAN',
  PASSPORT: 'Passport',
  BANK: 'Cheque / passbook',
  MEDICAL: 'Medical',
  POLICE: 'Police',
  PHOTO: 'Photo',
  NOMINEE_AADHAAR: "Nominee's Aadhaar",
};

/**
 * Picks which document the viewer shows (08 Dec 2026): pills that wrap onto a second line instead
 * of a segmented bar that cut off its last label. Uploaded ones carry a green tick; missing ones are
 * dashed and dimmed (they can still be picked, to show "Not uploaded").
 */
export function DocTabs({ value, onChange, uploaded }: { value: DocType; onChange: (d: DocType) => void; uploaded: (d: DocType) => boolean }) {
  return (
    <Group gap={6} mb="sm" role="tablist" aria-label="Document to show">
      {DOC_TYPES.map(({ code, label }) => {
        const on = code === value;
        const has = uploaded(code);
        const pill = (
          <Button
            key={code}
            role="tab"
            aria-selected={on}
            size="compact-sm"
            radius="xl"
            variant={on ? 'filled' : has ? 'default' : 'subtle'}
            color={on ? undefined : 'gray'}
            c={on ? undefined : has ? undefined : 'dimmed'}
            fw={on ? 600 : 500}
            style={!on && !has ? { border: '1px dashed var(--mantine-color-gray-4)' } : undefined}
            leftSection={has ? <IconCircleCheckFilled size={14} color={on ? 'white' : 'var(--mantine-color-green-6)'} /> : <IconCircleDashed size={14} />}
            onClick={() => onChange(code)}
          >
            {SHORT[code]}
          </Button>
        );
        return has ? pill : <Tooltip key={code} label={`${label} – not uploaded`} openDelay={300}>{pill}</Tooltip>;
      })}
    </Group>
  );
}
