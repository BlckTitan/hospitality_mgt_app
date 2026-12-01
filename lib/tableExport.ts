import { isValidElement, type ReactNode } from 'react';

export type ExportCell = string | number | null | undefined;

export type ExportColumn<T> = {
  label: string;
  value: (row: T) => ExportCell;
};

export type ExportDocument<T> = {
  title: string;
  filename: string;
  columns: ExportColumn<T>[];
  rows: T[];
  subtitle?: string;
};

const PAGE_CAP = 100;
const ROW_CAP = 5000;

export function textFromNode(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textFromNode).filter(Boolean).join(' ');
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode };
    return textFromNode(props.children);
  }
  return '';
}

export function cellString(value: ExportCell) {
  if (value == null) return '';
  return String(value);
}

function pdfText(value: string) {
  return value.replace(/[^\u0000-\u00FF]/g, (char) => (char === '₦' ? 'NGN ' : ''));
}

export function exportFilename(title: string) {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'report';
  const day = new Date().toISOString().slice(0, 10);
  return `${slug}-${day}`;
}

export function sheetName(title: string) {
  const cleaned = title.replace(/[\\/?*[\]:]/g, ' ').trim() || 'Report';
  return cleaned.slice(0, 31);
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function documentMatrix<T>(document: ExportDocument<T>) {
  const headers = document.columns.map((column) => column.label);
  const body = document.rows.map((row) =>
    document.columns.map((column) => {
      try {
        return column.value(row);
      } catch {
        return '';
      }
    }),
  );
  return { headers, body };
}

export async function collectQueryPages<T>(
  load: (cursor: string | undefined) => Promise<{
    page?: T[] | null;
    isDone?: boolean | null;
    continueCursor?: string | null;
  } | null | undefined>,
) {
  const rows: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let truncated = false;

  for (let page = 0; page < PAGE_CAP; page += 1) {
    const response = await load(cursor);
    const batch = response?.page;
    if (!Array.isArray(batch)) break;
    rows.push(...batch);
    if (rows.length >= ROW_CAP) {
      rows.length = ROW_CAP;
      truncated = true;
      break;
    }
    if (response?.isDone || !response?.continueCursor) break;
    if (seen.has(response.continueCursor)) break;
    seen.add(response.continueCursor);
    cursor = response.continueCursor;
    if (page === PAGE_CAP - 1) truncated = true;
  }

  return { rows, truncated };
}

function xmlEscape(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function columnName(index: number) {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concatBytes(chunks: Uint8Array[]) {
  const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function zipStored(files: { name: string; data: Uint8Array }[]) {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = new Uint8Array(30 + name.length + file.data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, file.data.length, true);
    view.setUint32(22, file.data.length, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(file.data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, file.data.length, true);
    centralView.setUint32(24, file.data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralBytes = concatBytes(centrals);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralBytes.length, true);
  endView.setUint32(16, offset, true);
  return concatBytes([...locals, centralBytes, end]);
}

function saveBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function sheetCell(value: ExportCell, ref: string) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"><v>${value}</v></c>`;
  }
  const text = xmlEscape(cellString(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''));
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
}

export async function downloadExcel<T>(document: ExportDocument<T>) {
  const { headers, body } = documentMatrix(document);
  const rows = [headers, ...body];
  const sheetData = rows
    .map((row, rowIndex) => {
      const cells = row.map((cell, columnIndex) => sheetCell(cell, `${columnName(columnIndex)}${rowIndex + 1}`)).join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join('');
  const encoder = new TextEncoder();
  const name = xmlEscape(sheetName(document.title));
  const files = [
    {
      name: '[Content_Types].xml',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`),
    },
    {
      name: '_rels/.rels',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    },
    {
      name: 'xl/workbook.xml',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`),
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetData}</sheetData></worksheet>`),
    },
  ];
  const bytes = zipStored(files);
  saveBlob(
    `${document.filename}.xlsx`,
    new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
  );
}

function pdfEscape(value: string) {
  return pdfText(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapPdfText(value: string, maxChars: number) {
  const text = pdfText(value).trim();
  if (!text) return [''];
  const limit = Math.max(4, maxChars);
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  const pushLong = (word: string) => {
    for (let index = 0; index < word.length; index += limit) lines.push(word.slice(index, index + limit));
  };
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= limit) current = next;
    else {
      if (current) lines.push(current);
      if (word.length > limit) pushLong(word);
      else current = word;
      if (word.length > limit) current = '';
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 8);
}

export async function downloadPdf<T>(document: ExportDocument<T>) {
  const { headers, body } = documentMatrix(document);
  const landscape = headers.length > 6;
  const pageWidth = landscape ? 842 : 595;
  const pageHeight = landscape ? 595 : 842;
  const margin = 36;
  const usable = pageWidth - margin * 2;
  const fontSize = 8;
  const lineHeight = 11;
  const samples = [headers, ...body.slice(0, 30)];
  const weights = headers.map((header, index) => {
    const longest = samples.reduce((width, row) => Math.max(width, cellString(row[index]).length), header.length);
    return Math.min(36, Math.max(8, longest));
  });
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const widths = weights.map((weight) => (weight / weightSum) * usable);
  const detail = [document.subtitle, `${document.rows.length} rows`, new Date().toLocaleString()].filter(Boolean).join('  ·  ');

  const tableRows = [headers.map(cellString), ...body.map((row) => row.map(cellString))];
  const pages: string[] = [];
  let commands: string[] = [];
  let pageNumber = 1;
  let cursor = pageHeight - margin;

  const finishPage = () => {
    commands.push(`BT /F1 8 Tf 0.4 0.4 0.4 rg 1 0 0 1 ${margin} 20 Tm (${pdfEscape(`Page ${pageNumber}`)}) Tj ET`);
    pages.push(commands.join('\n'));
    commands = [];
    pageNumber += 1;
    cursor = pageHeight - margin;
  };

  const ensureSpace = (height: number) => {
    if (cursor - height < 36) finishPage();
  };

  const textLine = (text: string, x: number, y: number, size: number, gray = '0 0 0') => {
    commands.push(`BT /F1 ${size} Tf ${gray} rg 1 0 0 1 ${x} ${y} Tm (${pdfEscape(text)}) Tj ET`);
  };

  ensureSpace(36);
  textLine(document.title, margin, cursor - 14, 14);
  cursor -= 18;
  textLine(detail, margin, cursor - 10, 9, '0.35 0.35 0.35');
  cursor -= 18;

  const paintRow = (cells: string[], header: boolean, shaded: boolean) => {
    const wrapped = cells.map((cell, index) => wrapPdfText(cell, Math.floor(widths[index] / (fontSize * 0.5)) - 1));
    const rowHeight = Math.max(...wrapped.map((lines) => lines.length)) * lineHeight + 6;
    ensureSpace(rowHeight);
    let x = margin;
    const y = cursor - rowHeight;
    wrapped.forEach((lines, index) => {
      const width = widths[index];
      if (header) commands.push(`0.06 0.09 0.15 rg ${x} ${y} ${width} ${rowHeight} re f`);
      else if (shaded) commands.push(`0.97 0.98 0.99 rg ${x} ${y} ${width} ${rowHeight} re f`);
      commands.push(`0.75 0.75 0.75 RG 0.4 w ${x} ${y} ${width} ${rowHeight} re S`);
      lines.forEach((line, lineIndex) => {
        textLine(line, x + 3, y + rowHeight - 10 - lineIndex * lineHeight, fontSize, header ? '1 1 1' : '0 0 0');
      });
      x += width;
    });
    cursor -= rowHeight;
  };

  tableRows.forEach((row, index) => paintRow(row, index === 0, index % 2 === 0));
  finishPage();

  const objects: string[] = [''];
  const pageIds: number[] = [];
  objects[1] = '';
  objects[2] = '';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  pages.forEach((stream) => {
    const data = stream.endsWith('\n') ? stream : `${stream}\n`;
    const contentId = objects.length;
    objects.push(`<< /Length ${data.length} >>\nstream\n${data}endstream`);
    const pageId = objects.length;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    );
    pageIds.push(pageId);
  });
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';

  let bodyText = '%PDF-1.4\n';
  const offsets = [0];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = bodyText.length;
    bodyText += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = bodyText.length;
  bodyText += `xref\n0 ${objects.length}\n`;
  bodyText += '0000000000 65535 f \n';
  for (let id = 1; id < objects.length; id += 1) {
    bodyText += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  bodyText += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const bytes = new Uint8Array(bodyText.length);
  for (let index = 0; index < bodyText.length; index += 1) bytes[index] = bodyText.charCodeAt(index) & 0xff;
  saveBlob(`${document.filename}.pdf`, new Blob([bytes], { type: 'application/pdf' }));
}

export function printDocument<T>(document: ExportDocument<T>) {
  const { headers, body } = documentMatrix(document);
  const frame = window.document.createElement('iframe');
  frame.setAttribute('title', document.title);
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  window.document.body.appendChild(frame);
  const printDocumentNode = frame.contentDocument;
  const printWindow = frame.contentWindow;
  if (!printDocumentNode || !printWindow) {
    frame.remove();
    throw new Error('Print is unavailable in this browser.');
  }

  const head = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('');
  const rows = body
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escapeHtml(cellString(cell))}</td>`).join('')}</tr>`,
    )
    .join('');
  const subtitle = document.subtitle ? `<p>${escapeHtml(document.subtitle)}</p>` : '';

  printDocumentNode.open();
  printDocumentNode.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(document.title)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #111; margin: 24px; }
    h1 { font-size: 18px; margin: 0 0 4px; }
    p { font-size: 12px; color: #444; margin: 0 0 12px; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #d4d4d4; padding: 6px 8px; font-size: 11px; text-align: left; vertical-align: top; }
    th { background: #f5f5f5; }
    tr:nth-child(even) td { background: #fafafa; }
  </style>
</head>
<body>
  <h1>${escapeHtml(document.title)}</h1>
  ${subtitle}
  <p>${document.rows.length} rows · ${escapeHtml(new Date().toLocaleString())}</p>
  <table>
    <thead><tr>${head}</tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`);
  printDocumentNode.close();

  const cleanup = () => frame.remove();
  printWindow.addEventListener('afterprint', cleanup, { once: true });
  printWindow.focus();
  printWindow.print();
  window.setTimeout(cleanup, 60_000);
}
