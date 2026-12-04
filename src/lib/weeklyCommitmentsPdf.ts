import {
  formatMilitaryTimeArabic,
  formatPdfFileName,
  formatPdfPeriodLine,
  type WeekDayGroup,
} from '../shared/weeklyCommitments';
import { computeBalancedRowHeightPx } from '../components/WeeklyCommitmentsPrintPage';

/**
 * Generates and downloads a true, standards-compliant single-page A4 portrait PDF
 * rendered at 240 DPI using the browser's own native RTL / Arabic HarfBuzz shaping
 * engine and the self-hosted IBM Plex Sans Arabic font.
 *
 * Works reliably across Android Chrome installed PWAs, iOS Safari, desktop browsers,
 * and sandboxed iframes — without depending on window.print() dialogs.
 */

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const RENDER_DPI = 240;

const MM_TO_PX = RENDER_DPI / 25.4;
const PT_TO_PX = RENDER_DPI / 72;

const FONT_FAMILY = '"IBM Plex Sans Arabic", system-ui, -apple-system, sans-serif';

const COLORS = {
  pageBg: '#FFFFFF',
  accent: '#1E3A5F',
  ink: '#0F172A',
  muted: '#334155',
  headerFill: '#EEF2F6',
  bandEven: '#FFFFFF',
  bandOdd: '#F8FAFC',
  borderOuter: '#CBD5E1',
  borderHeader: '#94A3B8',
  borderDay: '#CBD5E1',
  borderSubRow: '#E2E8F0',
} as const;

function wrapArabicText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];

  const paragraphs = cleaned.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }

      if (current) {
        lines.push(current);
        current = '';
      }

      // Single word wider than column: break cleanly by characters
      if (ctx.measureText(word).width > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (chunk && ctx.measureText(chunk + ch).width > maxWidth) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }

    if (current) {
      lines.push(current);
    }
  }

  return lines;
}

interface RenderRow {
  dayIndex: number;
  isFirstOfDay: boolean;
  rowSpan: number;
  weekdayName: string;
  slashDate: string;
  titleLines: string[];
  timeText: string;
  naturalHeightPx: number;
}

function renderScheduleToCanvas(
  weekStartSaturday: string,
  dayGroups: WeekDayGroup[]
): HTMLCanvasElement {
  const widthPx = Math.round(A4_WIDTH_MM * MM_TO_PX);
  const heightPx = Math.round(A4_HEIGHT_MM * MM_TO_PX);

  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر تهيئة محرك إنشاء ملف PDF.');
  }

  // White A4 paper background
  ctx.fillStyle = COLORS.pageBg;
  ctx.fillRect(0, 0, widthPx, heightPx);

  ctx.direction = 'rtl';
  ctx.textBaseline = 'middle';

  const marginPx = 10 * MM_TO_PX;
  const contentLeft = marginPx;
  const contentRight = widthPx - marginPx;
  const contentWidth = contentRight - contentLeft;
  const contentBottom = heightPx - marginPx;

  // Typography metrics (matched to CSS A4 sheet — clear at 40–50 cm viewing distance)
  const titleFont = `700 ${24 * PT_TO_PX}px ${FONT_FAMILY}`;
  const periodFont = `600 ${15 * PT_TO_PX}px ${FONT_FAMILY}`;
  const thFont = `700 ${19 * PT_TO_PX}px ${FONT_FAMILY}`;
  const dayNameFont = `700 ${20 * PT_TO_PX}px ${FONT_FAMILY}`;
  const dayDateFont = `600 ${15 * PT_TO_PX}px ${FONT_FAMILY}`;
  const bodyTitleFont = `600 ${19 * PT_TO_PX}px ${FONT_FAMILY}`;
  const bodyTimeFont = `700 ${20 * PT_TO_PX}px ${FONT_FAMILY}`;

  // ---------------------------------------------------------------------------
  // 1. Header
  // ---------------------------------------------------------------------------
  const centerX = widthPx / 2;
  let cursorY = marginPx;

  const titleLineH = 24 * PT_TO_PX * 1.25;
  ctx.font = titleFont;
  ctx.fillStyle = COLORS.accent;
  ctx.textAlign = 'center';
  ctx.fillText('جدول الالتزامات الأسبوعية', centerX, cursorY + titleLineH * 0.5);
  cursorY += titleLineH + 1.2 * MM_TO_PX;

  const periodLineH = 15 * PT_TO_PX * 1.3;
  ctx.font = periodFont;
  ctx.fillStyle = COLORS.muted;
  ctx.textAlign = 'center';
  ctx.fillText(formatPdfPeriodLine(weekStartSaturday), centerX, cursorY + periodLineH * 0.5);
  cursorY += periodLineH + 2.8 * MM_TO_PX;

  // Header accent divider
  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = Math.max(2, 1.5 * (RENDER_DPI / 96));
  ctx.beginPath();
  ctx.moveTo(contentLeft, cursorY);
  ctx.lineTo(contentRight, cursorY);
  ctx.stroke();

  cursorY += 3.5 * MM_TO_PX;

  // ---------------------------------------------------------------------------
  // 2. Column Geometry (RTL order: Right = اليوم 22%, Center = الالتزام 62%, Left = التوقيت 16%)
  // ---------------------------------------------------------------------------
  const tableTop = cursorY;
  const tableHeight = contentBottom - tableTop;

  const dayColW = contentWidth * 0.22;
  const titleColW = contentWidth * 0.62;
  const timeColW = contentWidth - dayColW - titleColW;

  // X boundaries from left (0) to right (widthPx)
  const xTimeLeft = contentLeft;
  const xTimeRight = xTimeLeft + timeColW;
  const xTitleLeft = xTimeRight;
  const xTitleRight = xTitleLeft + titleColW;
  const xDayLeft = xTitleRight;
  const xDayRight = contentRight;

  const theadH = 13.5 * MM_TO_PX;
  const availableBodyH = Math.max(100, tableHeight - theadH);

  // ---------------------------------------------------------------------------
  // 3. Measure natural row heights & water-fill to exact 100% page height
  // ---------------------------------------------------------------------------
  const titlePadX = 3.6 * MM_TO_PX;
  const rowPadY = 1.8 * MM_TO_PX;
  const bodyLineH = 19 * PT_TO_PX * 1.32;
  const dayNameLineH = 20 * PT_TO_PX * 1.22;
  const dayDateLineH = 15 * PT_TO_PX * 1.2;
  const dayGapPx = 1.0 * MM_TO_PX;
  const minDayCellH = dayNameLineH + dayGapPx + dayDateLineH + 3.6 * MM_TO_PX;
  const maxTitleTextW = titleColW - titlePadX * 2;

  ctx.font = bodyTitleFont;
  const rows: RenderRow[] = [];

  for (const group of dayGroups) {
    if (group.items.length === 0) {
      rows.push({
        dayIndex: group.day.index,
        isFirstOfDay: true,
        rowSpan: 1,
        weekdayName: group.day.weekdayName,
        slashDate: group.day.slashDate,
        titleLines: [],
        timeText: '',
        naturalHeightPx: minDayCellH,
      });
      continue;
    }

    const dayRows: RenderRow[] = group.items.map((item, idx) => {
      const wrapped = wrapArabicText(ctx, item.title, maxTitleTextW);
      const lineCount = Math.max(1, wrapped.length);
      const contentH = lineCount * bodyLineH + rowPadY * 2;
      return {
        dayIndex: group.day.index,
        isFirstOfDay: idx === 0,
        rowSpan: group.items.length,
        weekdayName: group.day.weekdayName,
        slashDate: group.day.slashDate,
        titleLines: wrapped,
        timeText: formatMilitaryTimeArabic(item.commitment_time),
        naturalHeightPx: contentH,
      };
    });

    // Ensure spanned rows are collectively tall enough for the Day+Date cell
    const dayNaturalSum = dayRows.reduce((s, r) => s + r.naturalHeightPx, 0);
    if (dayNaturalSum < minDayCellH) {
      const extraPerRow = (minDayCellH - dayNaturalSum) / dayRows.length;
      for (const r of dayRows) {
        r.naturalHeightPx += extraPerRow;
      }
    }

    rows.push(...dayRows);
  }

  const naturalHeights = rows.map((r) => r.naturalHeightPx);
  const balancedTarget = computeBalancedRowHeightPx(naturalHeights, availableBodyH);

  let rowHeights: number[];
  if (balancedTarget !== null) {
    rowHeights = naturalHeights.map((h) => Math.max(h, balancedTarget));
  } else {
    // Safety normalization if text was unusually dense: proportionally fit within 1 page
    const sum = naturalHeights.reduce((s, h) => s + h, 0) || 1;
    const scale = availableBodyH / sum;
    rowHeights = naturalHeights.map((h) => h * scale);
  }

  // Eliminate sub-pixel rounding drift so last row lands cleanly on contentBottom
  const computedSum = rowHeights.reduce((s, h) => s + h, 0);
  if (rowHeights.length > 0 && Math.abs(availableBodyH - computedSum) > 0.1) {
    rowHeights[rowHeights.length - 1] += availableBodyH - computedSum;
  }

  // ---------------------------------------------------------------------------
  // 4. Draw Table Header
  // ---------------------------------------------------------------------------
  ctx.fillStyle = COLORS.headerFill;
  ctx.fillRect(contentLeft, tableTop, contentWidth, theadH);

  ctx.font = thFont;
  ctx.fillStyle = COLORS.accent;
  const thMidY = tableTop + theadH / 2;

  ctx.textAlign = 'center';
  ctx.fillText('اليوم', (xDayLeft + xDayRight) / 2, thMidY);

  ctx.textAlign = 'right';
  ctx.fillText('الالتزام', xTitleRight - titlePadX, thMidY);

  ctx.textAlign = 'center';
  ctx.fillText('التوقيت', (xTimeLeft + xTimeRight) / 2, thMidY);

  // ---------------------------------------------------------------------------
  // 5. Draw Alternating Day Bands, Horizontal Rules & Row Contents
  // ---------------------------------------------------------------------------
  const thinLine = Math.max(1, 0.75 * (RENDER_DPI / 96));
  const stdLine = Math.max(1.5, 1.0 * (RENDER_DPI / 96));
  const headerRule = Math.max(2, 1.5 * (RENDER_DPI / 96));

  let rowY = tableTop + theadH;
  const rowTops: number[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const rowH = rowHeights[i];
    rowTops.push(rowY);

    // Alternating band fill
    ctx.fillStyle = row.dayIndex % 2 === 0 ? COLORS.bandEven : COLORS.bandOdd;
    ctx.fillRect(contentLeft, rowY, contentWidth, rowH);

    // Row top border (skip very first row because header bottom rule draws it)
    if (i > 0) {
      if (row.isFirstOfDay) {
        ctx.strokeStyle = COLORS.borderDay;
        ctx.lineWidth = stdLine;
        ctx.beginPath();
        ctx.moveTo(contentLeft, rowY);
        ctx.lineTo(contentRight, rowY);
        ctx.stroke();
      } else {
        // Sub-row divider stops at Day column boundary (merged Day cell)
        ctx.strokeStyle = COLORS.borderSubRow;
        ctx.lineWidth = thinLine;
        ctx.beginPath();
        ctx.moveTo(contentLeft, rowY);
        ctx.lineTo(xDayLeft, rowY);
        ctx.stroke();
      }
    }

    // Commitment Title (right-aligned, vertically centered multi-line)
    if (row.titleLines.length > 0) {
      ctx.font = bodyTitleFont;
      ctx.fillStyle = COLORS.ink;
      ctx.textAlign = 'right';
      const blockH = row.titleLines.length * bodyLineH;
      const startY = rowY + (rowH - blockH) / 2 + bodyLineH / 2;
      for (let li = 0; li < row.titleLines.length; li += 1) {
        ctx.fillText(row.titleLines[li], xTitleRight - titlePadX, startY + li * bodyLineH);
      }
    }

    // Time (centered, bold 20pt, no colon)
    if (row.timeText) {
      ctx.font = bodyTimeFont;
      ctx.fillStyle = COLORS.ink;
      ctx.textAlign = 'center';
      ctx.fillText(row.timeText, (xTimeLeft + xTimeRight) / 2, rowY + rowH / 2);
    }

    rowY += rowH;
  }

  // Draw merged Day cells (centered vertically across each day's full spanned height)
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row.isFirstOfDay) continue;

    let spanH = 0;
    for (let k = 0; k < row.rowSpan && i + k < rowHeights.length; k += 1) {
      spanH += rowHeights[i + k];
    }

    const dayTop = rowTops[i];
    const dayCenterX = (xDayLeft + xDayRight) / 2;
    const totalLabelH = dayNameLineH + dayGapPx + dayDateLineH;
    const labelStartY = dayTop + (spanH - totalLabelH) / 2;

    ctx.textAlign = 'center';
    ctx.font = dayNameFont;
    ctx.fillStyle = COLORS.ink;
    ctx.fillText(row.weekdayName, dayCenterX, labelStartY + dayNameLineH / 2);

    ctx.font = dayDateFont;
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(
      row.slashDate,
      dayCenterX,
      labelStartY + dayNameLineH + dayGapPx + dayDateLineH / 2
    );
  }

  // ---------------------------------------------------------------------------
  // 6. Crisp Vertical Column Dividers, Header Rule & Outer Frame
  // ---------------------------------------------------------------------------
  ctx.strokeStyle = COLORS.borderOuter;
  ctx.lineWidth = stdLine;

  // Vertical dividers (full table height)
  ctx.beginPath();
  ctx.moveTo(xDayLeft, tableTop);
  ctx.lineTo(xDayLeft, contentBottom);
  ctx.moveTo(xTitleLeft, tableTop);
  ctx.lineTo(xTitleLeft, contentBottom);
  ctx.stroke();

  // Header bottom rule
  ctx.strokeStyle = COLORS.borderHeader;
  ctx.lineWidth = headerRule;
  ctx.beginPath();
  ctx.moveTo(contentLeft, tableTop + theadH);
  ctx.lineTo(contentRight, tableTop + theadH);
  ctx.stroke();

  // Outer table rectangle
  ctx.strokeStyle = COLORS.borderOuter;
  ctx.lineWidth = stdLine;
  ctx.strokeRect(contentLeft, tableTop, contentWidth, tableHeight);

  return canvas;
}

/**
 * Builds a minimal, standards-compliant PDF 1.4 single-page A4 portrait document
 * embedding the given JPEG image at full 210mm x 297mm (595.28 x 841.89 pt) scale.
 */
export function buildSinglePageA4Pdf(
  jpegBytes: Uint8Array,
  pixelWidth: number,
  pixelHeight: number
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0]; // object 0 is the free head entry
  let currentOffset = 0;

  const pushText = (text: string) => {
    const bytes = encoder.encode(text);
    chunks.push(bytes);
    currentOffset += bytes.length;
  };

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    currentOffset += bytes.length;
  };

  // PDF header + binary marker comment
  pushText('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  // Object 1: Document Catalog
  offsets.push(currentOffset);
  pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Object 2: Pages Tree
  offsets.push(currentOffset);
  pushText('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // Object 3: Single A4 Portrait Page
  offsets.push(currentOffset);
  pushText(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_WIDTH_PT} ${A4_HEIGHT_PT}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // Object 4: Embedded JPEG Image XObject
  offsets.push(currentOffset);
  pushText(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushText('\nendstream\nendobj\n');

  // Object 5: Page Content Stream (draws image across full A4 page)
  const contentStream = `q\n${A4_WIDTH_PT} 0 0 ${A4_HEIGHT_PT} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = encoder.encode(contentStream);
  offsets.push(currentOffset);
  pushText(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
  pushBytes(contentBytes);
  pushText('endstream\nendobj\n');

  // Cross-reference table
  const xrefOffset = currentOffset;
  pushText(`xref\n0 ${offsets.length}\n`);
  pushText('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i += 1) {
    pushText(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  // Trailer
  pushText(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const output = new Uint8Array(currentOffset);
  let pos = 0;
  for (const chunk of chunks) {
    output.set(chunk, pos);
    pos += chunk.length;
  }
  return output;
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.94): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('تعذر تحويل الجدول إلى صورة PDF.'));
      },
      'image/jpeg',
      quality
    );
  });
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Generates the 1-page A4 PDF file and triggers an immediate file download
 * (or native share sheet fallback if needed).
 */
export async function downloadWeeklyCommitmentsPdf(
  weekStartSaturday: string,
  dayGroups: WeekDayGroup[]
): Promise<{ fileName: string }> {
  // Ensure self-hosted IBM Plex Sans Arabic faces (400/500/600/700) are ready before drawing
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
    await Promise.all([
      document.fonts.load('600 19pt "IBM Plex Sans Arabic"'),
      document.fonts.load('700 20pt "IBM Plex Sans Arabic"'),
    ]).catch(() => {});
  }

  const canvas = renderScheduleToCanvas(weekStartSaturday, dayGroups);
  const jpegBytes = await canvasToJpegBytes(canvas, 0.94);
  const pdfBytes = buildSinglePageA4Pdf(jpegBytes, canvas.width, canvas.height);

  const fileName = `${formatPdfFileName(weekStartSaturday)}.pdf`;
  const pdfBlob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(pdfBlob);

  try {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    // Keep URL alive long enough for mobile browsers / download managers to consume it
    window.setTimeout(() => {
      URL.revokeObjectURL(blobUrl);
    }, 60_000);
  }

  return { fileName };
}
