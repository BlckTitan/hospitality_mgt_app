import { isValidElement, type ReactNode } from 'react';

export type ExportCell = string | number | null | undefined;

export type ExportColumn<T> = {
  label: string;
  value: (row: T) => ExportCell;
};

export type ReportTone = 'navy' | 'green' | 'red' | 'amber' | 'blue' | 'teal' | 'slate';

export type ReportMetric = {
  label: string;
  value: string;
  /** Bar length. Leave unset for a figure that should stay a card only. */
  amount?: number;
  tone?: ReportTone;
};

export type ExportDocument<T> = {
  title: string;
  filename: string;
  columns: ExportColumn<T>[];
  rows: T[];
  subtitle?: string;
  propertyName?: string;
  period?: string;
  context?: string;
  metrics?: ReportMetric[];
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

const REPORT_COLOR: Record<ReportTone, { hex: string; soft: string; pdf: [number, number, number]; softPdf: [number, number, number] }> = {
  navy: { hex: '#0f2744', soft: '#e8eef5', pdf: [15, 39, 68], softPdf: [232, 238, 245] },
  green: { hex: '#166534', soft: '#dcfce7', pdf: [22, 101, 52], softPdf: [220, 252, 231] },
  red: { hex: '#991b1b', soft: '#fee2e2', pdf: [153, 27, 27], softPdf: [254, 226, 226] },
  amber: { hex: '#92400e', soft: '#fef3c7', pdf: [146, 64, 14], softPdf: [254, 243, 199] },
  blue: { hex: '#1e40af', soft: '#dbeafe', pdf: [30, 64, 175], softPdf: [219, 234, 254] },
  teal: { hex: '#0f766e', soft: '#ccfbf1', pdf: [15, 118, 110], softPdf: [204, 251, 241] },
  slate: { hex: '#334155', soft: '#f1f5f9', pdf: [51, 65, 85], softPdf: [241, 245, 249] },
};

const EXCEL_TONE: Record<ReportTone, number> = {
  green: 3,
  red: 4,
  amber: 5,
  blue: 6,
  teal: 7,
  navy: 8,
  slate: 9,
};

type BuiltSection = {
  title: string;
  tone: ReportTone;
  headers: string[];
  body: ExportCell[][];
};

type BuiltChartBar = {
  label: string;
  value: string;
  amount: number;
  tone: ReportTone;
};

type BuiltReport = {
  propertyName: string;
  title: string;
  period: string;
  context: string;
  prepared: string;
  metrics: ReportMetric[];
  chart: BuiltChartBar[];
  sections: BuiltSection[];
};

function pdfRgb(rgb: [number, number, number]) {
  return rgb.map((channel) => (channel / 255).toFixed(3)).join(' ');
}

function parseAmount(value: ExportCell) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[^0-9.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return null;
  const amount = Number(cleaned);
  return Number.isFinite(amount) ? amount : null;
}

function sectionTone(title: string, index: number): ReportTone {
  const key = title.toLowerCase();
  if (/(revenue|income|collected|top)/.test(key)) return 'green';
  if (/(expense|cost|shortage|late|slow)/.test(key)) return 'red';
  if (/(profit|result|gop)/.test(key)) return 'navy';
  if (/(open|pending|warn)/.test(key)) return 'amber';
  const cycle: ReportTone[] = ['blue', 'teal', 'green', 'amber', 'navy', 'slate'];
  return cycle[index % cycle.length];
}

function uniqueText(values: Array<string | undefined>) {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const value of values) {
    const text = value?.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    lines.push(text);
  }
  return lines;
}

function buildReport<T>(document: ExportDocument<T>): BuiltReport {
  const matrix = documentMatrix(document);
  const sectionIndex = matrix.headers.findIndex((header) => /^sections?$/i.test(header.trim()));
  const groups = new Map<string, ExportCell[][]>();
  if (sectionIndex >= 0) {
    for (const row of matrix.body) {
      const title = cellString(row[sectionIndex]).trim() || 'Other';
      const cells = row.filter((_, index) => index !== sectionIndex);
      const existing = groups.get(title);
      if (existing) existing.push(cells);
      else groups.set(title, [cells]);
    }
  }
  const detailHeaders = sectionIndex >= 0
    ? matrix.headers.filter((_, index) => index !== sectionIndex)
    : matrix.headers;
  const sections: BuiltSection[] = sectionIndex >= 0
    ? [...groups.entries()].map(([title, body], index) => ({
        title,
        tone: sectionTone(title, index),
        headers: detailHeaders,
        body,
      }))
    : [{
        title: document.title,
        tone: 'navy' as ReportTone,
        headers: matrix.headers,
        body: matrix.body,
      }];

  const metrics = document.metrics ?? [];
  const chart = chartBars(metrics, matrix);
  return {
    propertyName: document.propertyName?.trim() || '',
    title: document.title.trim() || 'Report',
    period: document.period?.trim() || 'All current records',
    context: uniqueText([document.context, document.subtitle]).join(' · '),
    prepared: new Date().toLocaleString(),
    metrics,
    chart,
    sections,
  };
}

function chartBars(
  metrics: ReportMetric[],
  matrix: { headers: string[]; body: ExportCell[][] },
): BuiltChartBar[] {
  const fromMetrics = metrics
    .filter((metric) => typeof metric.amount === 'number' && Number.isFinite(metric.amount) && metric.amount !== 0)
    .slice(0, 8)
    .map((metric, index) => ({
      label: metric.label,
      value: metric.value,
      amount: metric.amount as number,
      tone: metric.tone ?? (metric.amount! < 0 ? 'red' : sectionTone(metric.label, index)),
    }));
  if (fromMetrics.length > 0) return fromMetrics;
  if (matrix.body.length < 2 || matrix.body.length > 40) return [];

  const preferred = matrix.headers.findIndex((header) =>
    /revenue|amount|total|collected|profit|net|gross|sales/i.test(header),
  );
  const numericIndex = preferred >= 0
    ? preferred
    : matrix.headers.findIndex((_, index) => matrix.body.some((row) => parseAmount(row[index]) !== null));
  const labelIndex = matrix.headers.findIndex((_, index) => index !== numericIndex);
  if (numericIndex < 0 || labelIndex < 0) return [];

  return matrix.body
    .map((row) => ({
      label: cellString(row[labelIndex]) || matrix.headers[labelIndex],
      value: cellString(row[numericIndex]),
      amount: parseAmount(row[numericIndex]) ?? 0,
    }))
    .filter((bar) => bar.amount !== 0)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, 8)
    .map((bar, index) => ({
      ...bar,
      tone: bar.amount < 0 ? 'red' as ReportTone : sectionTone(bar.label, index),
    }));
}

function barShare(amount: number, max: number) {
  if (max <= 0) return 0;
  return Math.max(0.04, Math.min(1, Math.abs(amount) / max));
}

const EXCEL_BAR_SLOTS = 16;
const EXCEL_TRACK = 10;

function excelBarCells(bar: BuiltChartBar | undefined, max: number) {
  if (!bar || max <= 0) {
    return Array.from({ length: EXCEL_BAR_SLOTS }, () => ({ value: '' as ExportCell }));
  }
  const filled = Math.max(1, Math.round(barShare(bar.amount, max) * EXCEL_BAR_SLOTS));
  const toneStyle = EXCEL_TONE[bar.tone];
  return Array.from({ length: EXCEL_BAR_SLOTS }, (_, index) => ({
    value: '' as ExportCell,
    style: index < filled ? toneStyle : EXCEL_TRACK,
  }));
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

function sheetCell(value: ExportCell, ref: string, style?: number) {
  const styleAttr = style ? ` s="${style}"` : '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"${styleAttr}><v>${value}</v></c>`;
  }
  const text = xmlEscape(cellString(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''));
  return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
}

const EXCEL_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
</fonts>
<fills count="10">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF0F2744"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF166534"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF991B1B"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF92400E"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1E40AF"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF334155"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE5E7EB"/></patternFill></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="11">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="7" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="8" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="0" fillId="9" borderId="0" xfId="0" applyFill="1"/>
</cellXfs>
</styleSheet>`;

export async function downloadExcel<T>(document: ExportDocument<T>) {
  const report = buildReport(document);
  const width = Math.max(
    4,
    ...report.sections.map((section) => section.headers.length),
    report.chart.length > 0 ? 2 + EXCEL_BAR_SLOTS : 0,
  );
  const lines: { cells: { value: ExportCell; style?: number }[]; merge: boolean }[] = [
    { merge: true, cells: [{ value: report.propertyName || 'Property report', style: 1 }] },
    { merge: true, cells: [{ value: report.title, style: 1 }] },
    {
      merge: true,
      cells: [{
        value: [report.period, report.context, `Prepared ${report.prepared}`].filter(Boolean).join('   ·   '),
        style: 2,
      }],
    },
  ];
  const pad = (line: { cells: { value: ExportCell; style?: number }[]; merge: boolean }) => {
    const style = line.cells[0]?.style;
    while (line.merge && line.cells.length < width) line.cells.push({ value: '', style });
    return line;
  };
  if (report.metrics.length > 0) {
    lines.push({ merge: false, cells: [] });
    lines.push({ merge: true, cells: [{ value: 'Key figures', style: 8 }] });
    const chartHeader = report.chart.length > 0
      ? [{ value: 'Chart' as ExportCell, style: 9 }, ...Array.from({ length: EXCEL_BAR_SLOTS - 1 }, () => ({ value: '' as ExportCell, style: 9 }))]
      : [];
    lines.push({
      merge: false,
      cells: [
        { value: 'Figure', style: 9 },
        { value: 'Value', style: 9 },
        ...chartHeader,
      ],
    });
    const max = Math.max(...report.chart.map((bar) => Math.abs(bar.amount)), 0);
    for (const metric of report.metrics) {
      const bar = report.chart.find((item) => item.label === metric.label && item.value === metric.value);
      lines.push({
        merge: false,
        cells: [
          { value: metric.label },
          { value: metric.value },
          ...(report.chart.length > 0 ? excelBarCells(bar, max) : []),
        ],
      });
    }
  } else if (report.chart.length > 0) {
    lines.push({ merge: false, cells: [] });
    lines.push({ merge: true, cells: [{ value: 'Key figures', style: 8 }] });
    lines.push({
      merge: false,
      cells: [
        { value: 'Figure', style: 9 },
        { value: 'Value', style: 9 },
        { value: 'Chart', style: 9 },
        ...Array.from({ length: EXCEL_BAR_SLOTS - 1 }, () => ({ value: '' as ExportCell, style: 9 })),
      ],
    });
    const max = Math.max(...report.chart.map((bar) => Math.abs(bar.amount)));
    for (const bar of report.chart) {
      lines.push({
        merge: false,
        cells: [{ value: bar.label }, { value: bar.value }, ...excelBarCells(bar, max)],
      });
    }
  }
  for (const section of report.sections) {
    lines.push({ merge: false, cells: [] });
    lines.push({ merge: true, cells: [{ value: section.title, style: EXCEL_TONE[section.tone] }] });
    lines.push({
      merge: false,
      cells: section.headers.map((header) => ({ value: header, style: EXCEL_TONE[section.tone] })),
    });
    for (const row of section.body) {
      lines.push({ merge: false, cells: row.map((value) => ({ value })) });
    }
  }
  const merges: string[] = [];
  const sheetData = lines.map(pad).map((line, rowIndex) => {
    const rowNumber = rowIndex + 1;
    if (line.merge) merges.push(`A${rowNumber}:${columnName(width - 1)}${rowNumber}`);
    const cells = line.cells
      .map((cell, columnIndex) => sheetCell(cell.value, `${columnName(columnIndex)}${rowNumber}`, cell.style))
      .join('');
    return `<row r="${rowNumber}">${cells}</row>`;
  }).join('');
  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`
    : '';
  const encoder = new TextEncoder();
  const name = xmlEscape(sheetName(report.title));
  const files = [
    {
      name: '[Content_Types].xml',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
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
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    },
    {
      name: 'xl/styles.xml',
      data: encoder.encode(EXCEL_STYLES),
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetData}</sheetData>${mergeXml}</worksheet>`),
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
  const report = buildReport(document);
  const widest = Math.max(1, ...report.sections.map((section) => section.headers.length));
  const landscape = widest > 6;
  const pageWidth = landscape ? 842 : 595;
  const pageHeight = landscape ? 595 : 842;
  const margin = 36;
  const usable = pageWidth - margin * 2;
  const fontSize = 8;
  const lineHeight = 11;
  const pages: string[] = [];
  let commands: string[] = [];
  let pageNumber = 1;
  let cursor = pageHeight - margin;

  const finishPage = () => {
    commands.push(`BT /F1 8 Tf 0.75 0.8 0.86 rg 1 0 0 1 ${margin} 20 Tm (${pdfEscape(`${report.propertyName || report.title}  ·  ${report.period}  ·  Page ${pageNumber}`)}) Tj ET`);
    pages.push(commands.join('\n'));
    commands = [];
    pageNumber += 1;
    cursor = pageHeight - margin;
  };

  const textLine = (text: string, x: number, y: number, size: number, color = '0 0 0') => {
    commands.push(`BT /F1 ${size} Tf ${color} rg 1 0 0 1 ${x} ${y} Tm (${pdfEscape(text)}) Tj ET`);
  };

  const paintBanner = (slim: boolean) => {
    const height = slim ? 22 : 68;
    const y = cursor - height;
    commands.push(`${pdfRgb(REPORT_COLOR.navy.pdf)} rg ${margin} ${y} ${usable} ${height} re f`);
    if (slim) {
      textLine(`${report.propertyName || 'Property'}   ·   ${report.title}   ·   ${report.period}`, margin + 8, y + 7, 8, '1 1 1');
    } else {
      let textY = y + height - 16;
      textLine((report.propertyName || 'Property report').toUpperCase(), margin + 10, textY, 8, '0.78 0.84 0.9');
      textY -= 16;
      textLine(report.title, margin + 10, textY, 14, '1 1 1');
      textY -= 14;
      textLine(`Period  ${report.period}`, margin + 10, textY, 9, '0.9 0.93 0.96');
      textY -= 12;
      const context = [report.context, `Prepared ${report.prepared}`].filter(Boolean).join('    ·    ');
      textLine(context, margin + 10, textY, 8, '0.75 0.8 0.86');
    }
    cursor = y - 12;
  };

  const ensureSpace = (height: number) => {
    if (cursor - height >= 36) return;
    finishPage();
    paintBanner(true);
  };

  const paintRow = (cells: string[], widths: number[], tone: ReportTone, header: boolean, shaded: boolean) => {
    const wrapped = cells.map((cell, index) => wrapPdfText(cell, Math.floor(widths[index] / (fontSize * 0.5)) - 1));
    const rowHeight = Math.max(...wrapped.map((lines) => lines.length), 1) * lineHeight + 6;
    ensureSpace(rowHeight);
    let x = margin;
    const y = cursor - rowHeight;
    const fill = header ? REPORT_COLOR[tone].pdf : shaded ? REPORT_COLOR[tone].softPdf : [255, 255, 255] as [number, number, number];
    wrapped.forEach((lines, index) => {
      const width = widths[index];
      commands.push(`${pdfRgb(fill)} rg ${x} ${y} ${width} ${rowHeight} re f`);
      commands.push(`0.82 0.84 0.88 RG 0.4 w ${x} ${y} ${width} ${rowHeight} re S`);
      lines.forEach((line, lineIndex) => {
        textLine(line, x + 3, y + rowHeight - 10 - lineIndex * lineHeight, fontSize, header ? '1 1 1' : '0.1 0.12 0.16');
      });
      x += width;
    });
    cursor -= rowHeight;
  };

  paintBanner(false);

  if (report.metrics.length > 0) {
    const perRow = Math.min(4, report.metrics.length);
    const gap = 6;
    const boxWidth = (usable - gap * (perRow - 1)) / perRow;
    for (let start = 0; start < report.metrics.length; start += perRow) {
      const row = report.metrics.slice(start, start + perRow);
      ensureSpace(36);
      const y = cursor - 34;
      row.forEach((metric, index) => {
        const tone = metric.tone ?? sectionTone(metric.label, start + index);
        const x = margin + index * (boxWidth + gap);
        commands.push(`${pdfRgb(REPORT_COLOR[tone].softPdf)} rg ${x} ${y} ${boxWidth} 34 re f`);
        commands.push(`${pdfRgb(REPORT_COLOR[tone].pdf)} rg ${x} ${y + 30} ${boxWidth} 4 re f`);
        textLine(metric.label, x + 6, y + 16, 7, pdfRgb(REPORT_COLOR[tone].pdf));
        textLine(metric.value, x + 6, y + 5, 9, '0.1 0.12 0.16');
      });
      cursor = y - 8;
    }
  }

  if (report.chart.length > 0) {
    const rowHeight = 18;
    const chartHeight = 28 + report.chart.length * rowHeight;
    ensureSpace(Math.min(chartHeight, 120));
    textLine('Key figures', margin, cursor - 14, 12, pdfRgb(REPORT_COLOR.navy.pdf));
    cursor -= 22;
    const max = Math.max(...report.chart.map((bar) => Math.abs(bar.amount)));
    const labelWidth = 120;
    const valueWidth = 90;
    const barMax = usable - labelWidth - valueWidth;
    report.chart.forEach((bar) => {
      ensureSpace(rowHeight);
      const y = cursor - 14;
      commands.push(`0.93 0.94 0.96 rg ${margin + labelWidth} ${y - 1} ${barMax} 12 re f`);
      const barWidth = Math.max(6, barShare(bar.amount, max) * barMax);
      commands.push(`${pdfRgb(REPORT_COLOR[bar.tone].pdf)} rg ${margin + labelWidth} ${y - 1} ${barWidth} 12 re f`);
      textLine(bar.label, margin, y + 1, 8, '0.15 0.18 0.22');
      textLine(bar.value, margin + labelWidth + barMax + 6, y + 1, 8, '0.15 0.18 0.22');
      cursor -= rowHeight;
    });
    cursor -= 8;
  }

  const severalSections = report.sections.length > 1;
  for (const section of report.sections) {
    if (severalSections) {
      ensureSpace(18);
      const y = cursor - 16;
      commands.push(`${pdfRgb(REPORT_COLOR[section.tone].pdf)} rg ${margin} ${y} ${usable} 16 re f`);
      textLine(section.title, margin + 8, y + 4, 9, '1 1 1');
      cursor = y - 4;
    }
    const samples = [section.headers, ...section.body.slice(0, 30).map((row) => row.map(cellString))];
    const weights = section.headers.map((header, index) => {
      const longest = samples.reduce((width, row) => Math.max(width, cellString(row[index]).length), header.length);
      return Math.min(36, Math.max(8, longest));
    });
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const widths = weights.map((weight) => (weight / weightSum) * usable);
    paintRow(section.headers, widths, section.tone, true, false);
    section.body.forEach((row, index) => {
      paintRow(row.map(cellString), widths, section.tone, false, index % 2 === 1);
    });
    cursor -= 10;
  }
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
  const report = buildReport(document);
  const frame = window.document.createElement('iframe');
  frame.setAttribute('title', report.title);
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

  const max = Math.max(...report.chart.map((bar) => Math.abs(bar.amount)), 0);
  const metricCards = report.metrics
    .map((metric, index) => {
      const tone = metric.tone ?? sectionTone(metric.label, index);
      const color = REPORT_COLOR[tone];
      return `<div class="metric" style="background:${color.soft};border-top:4px solid ${color.hex}"><span>${escapeHtml(metric.label)}</span><strong>${escapeHtml(metric.value)}</strong></div>`;
    })
    .join('');
  const chart = report.chart
    .map((bar) => {
      const width = Math.round(barShare(bar.amount, max) * 100);
      return `<div class="bar-row"><span class="bar-label">${escapeHtml(bar.label)}</span><span class="bar-track"><span class="bar-fill" style="width:${width}%;background:${REPORT_COLOR[bar.tone].hex}"></span></span><span class="bar-value">${escapeHtml(bar.value)}</span></div>`;
    })
    .join('');
  const severalSections = report.sections.length > 1;
  const sections = report.sections
    .map((section) => {
      const color = REPORT_COLOR[section.tone];
      const head = section.headers.map((header) => `<th style="background:${color.hex}">${escapeHtml(header)}</th>`).join('');
      const rows = section.body
        .map(
          (row, index) =>
            `<tr>${row.map((cell) => `<td style="${index % 2 === 1 ? `background:${color.soft}` : ''}">${escapeHtml(cellString(cell))}</td>`).join('')}</tr>`,
        )
        .join('');
      const heading = severalSections
        ? `<h2 style="background:${color.hex}">${escapeHtml(section.title)}</h2>`
        : '';
      return `<section>${heading}<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></section>`;
    })
    .join('');

  printDocumentNode.open();
  printDocumentNode.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(report.title)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #111827; margin: 24px; }
    header { background: #0f2744; color: #fff; padding: 16px 18px; margin: 0 0 16px; }
    header p { margin: 0; }
    .property { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #d6e0ea; }
    h1 { font-size: 22px; margin: 4px 0; }
    .period { font-size: 13px; }
    .context { font-size: 11px; color: #d6e0ea; margin-top: 4px; }
    h2 { color: #fff; font-size: 13px; margin: 16px 0 0; padding: 6px 8px; }
    .metrics { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
    .metric { min-width: 140px; flex: 1; padding: 8px 10px; }
    .metric span { display: block; font-size: 11px; }
    .metric strong { display: block; font-size: 16px; margin-top: 2px; }
    .chart { margin: 0 0 16px; border: 1px solid #d4d4d8; padding: 12px 14px; }
    .chart h2 { background: transparent; color: #0f2744; padding: 0; margin: 0 0 10px; font-size: 14px; }
    .bar-row { display: flex; align-items: center; gap: 8px; margin: 6px 0; font-size: 12px; }
    .bar-label { width: 140px; }
    .bar-track { flex: 1; background: #e5e7eb; height: 16px; }
    .bar-fill { display: block; height: 16px; }
    .bar-value { width: 120px; text-align: right; font-weight: 600; }
    table { border-collapse: collapse; width: 100%; margin-bottom: 8px; }
    th, td { border: 1px solid #d4d4d8; padding: 6px 8px; font-size: 11px; text-align: left; vertical-align: top; }
    th { color: #fff; }
    @media print { body { margin: 12px; } }
  </style>
</head>
<body>
  <header>
    <p class="property">${escapeHtml(report.propertyName || 'Property report')}</p>
    <h1>${escapeHtml(report.title)}</h1>
    <p class="period">Period: ${escapeHtml(report.period)}</p>
    <p class="context">${escapeHtml([report.context, `Prepared ${report.prepared}`].filter(Boolean).join(' · '))}</p>
  </header>
  ${metricCards ? `<div class="metrics">${metricCards}</div>` : ''}
  ${chart ? `<section class="chart"><h2>Key figures</h2>${chart}</section>` : ''}
  ${sections}
</body>
</html>`);
  printDocumentNode.close();

  const cleanup = () => frame.remove();
  printWindow.addEventListener('afterprint', cleanup, { once: true });
  printWindow.focus();
  printWindow.print();
  window.setTimeout(cleanup, 60_000);
}
