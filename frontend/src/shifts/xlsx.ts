import { strFromU8, unzipSync } from 'fflate';

/** Minimal .xlsx reader: first sheet as rows of cell values (strings or numbers). */
export function readFirstSheet(buf: ArrayBuffer): (string | number | null)[][] {
  const files = unzipSync(new Uint8Array(buf));
  const xml = (path: string) => {
    const f = files[path];
    return f ? new DOMParser().parseFromString(strFromU8(f), 'application/xml') : null;
  };
  const shared: string[] = [];
  const ss = xml('xl/sharedStrings.xml');
  if (ss) for (const si of Array.from(ss.getElementsByTagName('si'))) shared.push(Array.from(si.getElementsByTagName('t')).map((t) => t.textContent ?? '').join(''));

  const wb = xml('xl/workbook.xml');
  const rels = xml('xl/_rels/workbook.xml.rels');
  const first = wb?.getElementsByTagName('sheet')[0];
  const rid = first?.getAttribute('r:id') ?? first?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  const target = rels ? Array.from(rels.getElementsByTagName('Relationship')).find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target') : null;
  const sheetPath = target ? (target.startsWith('/') ? target.slice(1) : target.startsWith('xl/') ? target : `xl/${target}`) : 'xl/worksheets/sheet1.xml';
  const sheet = xml(sheetPath);
  if (!sheet) throw new Error('This file has no worksheet');

  const colIndex = (ref: string) => {
    let n = 0;
    for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64;
    return n - 1;
  };
  const rows: (string | number | null)[][] = [];
  for (const row of Array.from(sheet.getElementsByTagName('row'))) {
    const out: (string | number | null)[] = [];
    for (const c of Array.from(row.getElementsByTagName('c'))) {
      const t = c.getAttribute('t');
      const v = c.getElementsByTagName('v')[0]?.textContent ?? null;
      let val: string | number | null;
      if (t === 's') val = v === null ? null : shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = Array.from(c.getElementsByTagName('t')).map((x) => x.textContent ?? '').join('');
      else if (t === 'str' || t === 'b') val = v;
      else val = v === null ? null : Number(v);
      out[colIndex(c.getAttribute('r') ?? 'A')] = val;
    }
    rows[Number(row.getAttribute('r')) - 1] = Array.from(out, (x) => x ?? null);
  }
  return Array.from(rows, (r) => r ?? []);
}
