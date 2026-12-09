import { Button } from '@mantine/core';
import { IconExternalLink } from '@tabler/icons-react';

/**
 * "Open in new tab" for a document or picture (08 Dec 2026) – the same short-lived signed link the
 * viewer uses (served inline), so the browser shows it full size, to zoom or print.
 */
export function OpenInNewTab({ url }: { url: string }) {
  return (
    <Button component="a" href={url} target="_blank" rel="noopener noreferrer" size="xs" variant="default" leftSection={<IconExternalLink size={14} />}>
      Open in new tab
    </Button>
  );
}

/** the toolbar above a PDF, so it has the same button as a picture */
export function PdfView({ url, title }: { url: string; title: string }) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
        <OpenInNewTab url={url} />
      </div>
      <iframe title={title} src={url} style={{ width: '100%', height: '70vh', border: 0, borderRadius: 8, background: '#f1f3f5' }} />
    </div>
  );
}
