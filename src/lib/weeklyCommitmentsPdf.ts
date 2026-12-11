import {
  formatMilitaryTimeArabic,
  formatPdfFileName,
  formatPdfPeriodLine,
  type WeekDayGroup,
} from '../shared/weeklyCommitments';
import {
  computeBalancedRowHeightPx,
  type WeeklyPdfTemplateId,
} from '../components/WeeklyCommitmentsPrintPage';

/**
 * Generates and downloads a true, standards-compliant single-page A4 portrait PDF
 * rendered at 240 DPI using the browser's own native RTL / Arabic shaping engine
 * and Times New Roman typography.
 *
 * All 4 selectable templates use 100% pure white (#FFFFFF) backgrounds with crisp
 * black borders and zero heavy fills to minimize printer ink consumption.
 */

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const RENDER_DPI = 240;

const MM_TO_PX = RENDER_DPI / 25.4;
const PT_TO_PX = RENDER_DPI / 72;

const FONT_FAMILY =
  '"Times New Roman", Times, "Simplified Arabic", "Traditional Arabic", Georgia, serif';

const INK = {
  pageBg: '#FFFFFF',
  black: '#000000',
  dark: '#111111',
  muted: '#222222',
  subLine: '#4B5563',
  hairLine: '#6B7280',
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
  dayGroups: WeekDayGroup[],
  template: WeeklyPdfTemplateId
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

  // Pure white ink-saving paper background
  ctx.fillStyle = INK.pageBg;
  ctx.fillRect(0, 0, widthPx, heightPx);

  ctx.direction = 'rtl';
  ctx.textBaseline = 'middle';

  const pxScale = RENDER_DPI / 96;
  const thinLine = Math.max(1.4, 0.85 * pxScale);
  const stdLine = Math.max(2.2, 1.3 * pxScale);
  const boldLine = Math.max(3.6, 2.0 * pxScale);

  const marginPx = 10 * MM_TO_PX;
  const frameInset = template === 'framed' ? 4.5 * MM_TO_PX : 0;

  // Template 4 ('framed'): crisp full-page outer frame
  if (template === 'framed') {
    const outerX = marginPx;
    const outerY = marginPx;
    const outerW = widthPx - marginPx * 2;
    const outerH = heightPx - marginPx * 2;
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = stdLine;
    ctx.strokeRect(outerX, outerY, outerW, outerH);

    // Subtle inset corner ticks (pure black lines, zero fill)
    const tick = 3.5 * MM_TO_PX;
    const gap = 1.4 * MM_TO_PX;
    ctx.lineWidth = thinLine;
    // Top-left
    ctx.beginPath();
    ctx.moveTo(outerX + gap, outerY + gap + tick);
    ctx.lineTo(outerX + gap, outerY + gap);
    ctx.lineTo(outerX + gap + tick, outerY + gap);
    // Top-right
    ctx.moveTo(outerX + outerW - gap - tick, outerY + gap);
    ctx.lineTo(outerX + outerW - gap, outerY + gap);
    ctx.lineTo(outerX + outerW - gap, outerY + gap + tick);
    // Bottom-left
    ctx.moveTo(outerX + gap, outerY + outerH - gap - tick);
    ctx.lineTo(outerX + gap, outerY + outerH - gap);
    ctx.lineTo(outerX + gap + tick, outerY + outerH - gap);
    // Bottom-right
    ctx.moveTo(outerX + outerW - gap - tick, outerY + outerH - gap);
    ctx.lineTo(outerX + outerW - gap, outerY + outerH - gap);
    ctx.lineTo(outerX + outerW - gap, outerY + outerH - gap - tick);
    ctx.stroke();
  }

  const contentLeft = marginPx + frameInset;
  const contentRight = widthPx - marginPx - frameInset;
  const contentWidth = contentRight - contentLeft;
  const footerReserve = template === 'framed' ? 7.5 * MM_TO_PX : 0;
  const contentBottom = heightPx - marginPx - frameInset - footerReserve;

  const titlePt = template === 'minimal' || template === 'framed' ? 24 : 26;
  const periodPt = template === 'minimal' || template === 'framed' ? 15 : 16;
  const titleFont = `700 ${titlePt * PT_TO_PX}px ${FONT_FAMILY}`;
  const periodFont = `700 ${periodPt * PT_TO_PX}px ${FONT_FAMILY}`;
  const thFont = `700 ${20 * PT_TO_PX}px ${FONT_FAMILY}`;
  const dayNameFont = `700 ${21 * PT_TO_PX}px ${FONT_FAMILY}`;
  const dayDateFont = `700 ${16 * PT_TO_PX}px ${FONT_FAMILY}`;
  const bodyTitleFont = `700 ${20 * PT_TO_PX}px ${FONT_FAMILY}`;
  const bodyTimeFont = `700 ${21 * PT_TO_PX}px ${FONT_FAMILY}`;

  // ---------------------------------------------------------------------------
  // 1. Header (Distinct per template, 100% pure white background)
  // ---------------------------------------------------------------------------
  const centerX = (contentLeft + contentRight) / 2;
  let cursorY = marginPx + frameInset;
  const periodText = formatPdfPeriodLine(weekStartSaturday);

  if (template === 'minimal') {
    // Split editorial header: Title on right, Period on left, clean bottom rule
    const rowH = titlePt * PT_TO_PX * 1.28;
    ctx.font = titleFont;
    ctx.fillStyle = INK.black;
    ctx.textAlign = 'right';
    ctx.fillText('جدول الالتزامات الأسبوعية', contentRight, cursorY + rowH * 0.5);

    ctx.font = periodFont;
    ctx.fillStyle = INK.dark;
    ctx.textAlign = 'left';
    ctx.fillText(periodText, contentLeft, cursorY + rowH * 0.56);

    cursorY += rowH + 3.2 * MM_TO_PX;
  } else if (template === 'grid') {
    // Boxed masthead joined directly above the grid table
    const boxTop = cursorY;
    const titleLineH = titlePt * PT_TO_PX * 1.2;
    const periodLineH = periodPt * PT_TO_PX * 1.24;
    const padY = 3 * MM_TO_PX;
    const ruleGap = 2.2 * MM_TO_PX;
    const boxH = padY + titleLineH + ruleGap + periodLineH + padY;

    ctx.font = titleFont;
    ctx.fillStyle = INK.black;
    ctx.textAlign = 'center';
    ctx.fillText('جدول الالتزامات الأسبوعية', centerX, boxTop + padY + titleLineH * 0.5);

    // Short centered accent hairline between title and period
    const shortRuleY = boxTop + padY + titleLineH + ruleGap * 0.5;
    const halfRule = 22 * MM_TO_PX;
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(centerX - halfRule, shortRuleY);
    ctx.lineTo(centerX + halfRule, shortRuleY);
    ctx.stroke();

    ctx.font = periodFont;
    ctx.fillStyle = INK.dark;
    ctx.textAlign = 'center';
    ctx.fillText(
      periodText,
      centerX,
      boxTop + padY + titleLineH + ruleGap + periodLineH * 0.5
    );

    ctx.strokeStyle = INK.black;
    ctx.lineWidth = boldLine;
    ctx.strokeRect(contentLeft, boxTop, contentWidth, boxH);

    // Seamless join with table below
    cursorY = boxTop + boxH;
  } else if (template === 'framed') {
    // Centered decree banner bounded by thin top & bottom rules
    const padY = 2.6 * MM_TO_PX;
    const titleLineH = titlePt * PT_TO_PX * 1.2;
    const periodLineH = periodPt * PT_TO_PX * 1.25;
    const bannerTop = cursorY;
    const bannerH = padY + titleLineH + 1.4 * MM_TO_PX + periodLineH + padY;

    ctx.strokeStyle = INK.black;
    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(contentLeft, bannerTop);
    ctx.lineTo(contentRight, bannerTop);
    ctx.moveTo(contentLeft, bannerTop + bannerH);
    ctx.lineTo(contentRight, bannerTop + bannerH);
    ctx.stroke();

    ctx.font = titleFont;
    ctx.fillStyle = INK.black;
    ctx.textAlign = 'center';
    ctx.fillText('جدول الالتزامات الأسبوعية', centerX, bannerTop + padY + titleLineH * 0.5);

    ctx.font = periodFont;
    ctx.fillStyle = INK.dark;
    ctx.fillText(
      periodText,
      centerX,
      bannerTop + padY + titleLineH + 1.4 * MM_TO_PX + periodLineH * 0.5
    );

    cursorY = bannerTop + bannerH + 3.6 * MM_TO_PX;
  } else {
    // 'classic': Centered formal title with classic double rule underneath
    const titleLineH = titlePt * PT_TO_PX * 1.22;
    ctx.font = titleFont;
    ctx.fillStyle = INK.black;
    ctx.textAlign = 'center';
    ctx.fillText('جدول الالتزامات الأسبوعية', centerX, cursorY + titleLineH * 0.5);
    cursorY += titleLineH + 1.2 * MM_TO_PX;

    const periodLineH = periodPt * PT_TO_PX * 1.28;
    ctx.font = periodFont;
    ctx.fillStyle = INK.dark;
    ctx.fillText(periodText, centerX, cursorY + periodLineH * 0.5);
    cursorY += periodLineH + 2.6 * MM_TO_PX;

    // Double horizontal header underline
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = boldLine;
    ctx.beginPath();
    ctx.moveTo(contentLeft, cursorY);
    ctx.lineTo(contentRight, cursorY);
    ctx.stroke();

    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(contentLeft, cursorY + 1.3 * MM_TO_PX);
    ctx.lineTo(contentRight, cursorY + 1.3 * MM_TO_PX);
    ctx.stroke();

    cursorY += 4.6 * MM_TO_PX;
  }

  // ---------------------------------------------------------------------------
  // 2. Column Geometry (RTL: Right = اليوم 22%, Center = الالتزام 62%, Left = التوقيت 16%)
  // ---------------------------------------------------------------------------
  const outerDoubleGap = template === 'classic' ? 1.4 * MM_TO_PX : 0;
  const tableLeft = contentLeft + outerDoubleGap;
  const tableRight = contentRight - outerDoubleGap;
  const tableWidth = tableRight - tableLeft;
  const tableTop = cursorY + outerDoubleGap;
  const tableBottom = contentBottom - outerDoubleGap;
  const tableHeight = tableBottom - tableTop;

  const dayColW = tableWidth * 0.22;
  const titleColW = tableWidth * 0.62;
  const timeColW = tableWidth - dayColW - titleColW;

  const xTimeLeft = tableLeft;
  const xTimeRight = xTimeLeft + timeColW;
  const xTitleLeft = xTimeRight;
  const xTitleRight = xTitleLeft + titleColW;
  const xDayLeft = xTitleRight;
  const xDayRight = tableRight;

  const theadH = 13.5 * MM_TO_PX;
  const availableBodyH = Math.max(100, tableHeight - theadH);

  // ---------------------------------------------------------------------------
  // 3. Measure natural row heights & water-fill to exact 100% page height
  // ---------------------------------------------------------------------------
  const titlePadX = 3.6 * MM_TO_PX;
  const rowPadY = 2.0 * MM_TO_PX;
  const bodyLineH = 20 * PT_TO_PX * 1.3;
  const dayNameLineH = 21 * PT_TO_PX * 1.2;
  const dayDateLineH = 16 * PT_TO_PX * 1.18;
  const dayGapPx = (template === 'grid' ? 2.0 : 1.0) * MM_TO_PX;
  const minDayCellH = dayNameLineH + dayGapPx + dayDateLineH + 4.0 * MM_TO_PX;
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
    const sum = naturalHeights.reduce((s, h) => s + h, 0) || 1;
    const scale = availableBodyH / sum;
    rowHeights = naturalHeights.map((h) => h * scale);
  }

  const computedSum = rowHeights.reduce((s, h) => s + h, 0);
  if (rowHeights.length > 0 && Math.abs(availableBodyH - computedSum) > 0.1) {
    rowHeights[rowHeights.length - 1] += availableBodyH - computedSum;
  }

  // ---------------------------------------------------------------------------
  // 4. Draw Pure White Table Header Labels (Zero ink fill!)
  // ---------------------------------------------------------------------------
  ctx.font = thFont;
  ctx.fillStyle = INK.black;
  const thMidY = tableTop + theadH / 2;

  ctx.textAlign = 'center';
  ctx.fillText('اليوم', (xDayLeft + xDayRight) / 2, thMidY);

  ctx.textAlign = 'right';
  ctx.fillText('الالتزام', xTitleRight - titlePadX, thMidY);

  ctx.textAlign = 'center';
  ctx.fillText('التوقيت', (xTimeLeft + xTimeRight) / 2, thMidY);

  // ---------------------------------------------------------------------------
  // 5. Draw Horizontal Rules & Row Contents (100% white cells!)
  // ---------------------------------------------------------------------------
  let rowY = tableTop + theadH;
  const rowTops: number[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const rowH = rowHeights[i];
    rowTops.push(rowY);

    if (i > 0) {
      if (row.isFirstOfDay) {
        ctx.save();
        ctx.strokeStyle = INK.black;
        ctx.lineWidth = stdLine;
        ctx.beginPath();
        ctx.moveTo(tableLeft, rowY);
        ctx.lineTo(tableRight, rowY);
        ctx.stroke();
        ctx.restore();
      } else {
        // Sub-row divider stops at Day column boundary (merged Day cell)
        ctx.save();
        ctx.strokeStyle = INK.subLine;
        ctx.lineWidth = thinLine;
        if (template === 'classic') {
          ctx.setLineDash([4 * pxScale, 3 * pxScale]);
        } else if (template === 'framed') {
          ctx.setLineDash([1.6 * pxScale, 2.5 * pxScale]);
        }
        ctx.beginPath();
        ctx.moveTo(tableLeft, rowY);
        ctx.lineTo(xDayLeft, rowY);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Commitment Title
    if (row.titleLines.length > 0) {
      ctx.font = bodyTitleFont;
      ctx.fillStyle = INK.black;
      ctx.textAlign = 'right';
      const blockH = row.titleLines.length * bodyLineH;
      const startY = rowY + (rowH - blockH) / 2 + bodyLineH / 2;
      for (let li = 0; li < row.titleLines.length; li += 1) {
        ctx.fillText(row.titleLines[li], xTitleRight - titlePadX, startY + li * bodyLineH);
      }
    }

    // Military Time
    if (row.timeText) {
      ctx.font = bodyTimeFont;
      ctx.fillStyle = INK.black;
      ctx.textAlign = 'center';
      ctx.fillText(row.timeText, (xTimeLeft + xTimeRight) / 2, rowY + rowH / 2);
    }

    rowY += rowH;
  }

  // Draw merged Day cells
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
    ctx.fillStyle = INK.black;
    ctx.fillText(row.weekdayName, dayCenterX, labelStartY + dayNameLineH / 2);

    if (template === 'grid') {
      const sepY = labelStartY + dayNameLineH + dayGapPx * 0.5;
      const sepHalf = 8 * MM_TO_PX;
      ctx.strokeStyle = INK.black;
      ctx.lineWidth = thinLine;
      ctx.beginPath();
      ctx.moveTo(dayCenterX - sepHalf, sepY);
      ctx.lineTo(dayCenterX + sepHalf, sepY);
      ctx.stroke();
    }

    ctx.font = dayDateFont;
    ctx.fillStyle = INK.dark;
    ctx.fillText(
      row.slashDate,
      dayCenterX,
      labelStartY + dayNameLineH + dayGapPx + dayDateLineH / 2
    );
  }

  // ---------------------------------------------------------------------------
  // 6. Crisp Black Vertical Column Dividers, Header Rule & Template Borders
  // ---------------------------------------------------------------------------
  ctx.strokeStyle = template === 'minimal' ? INK.subLine : INK.black;
  ctx.lineWidth = template === 'minimal' ? thinLine : stdLine;
  ctx.beginPath();
  ctx.moveTo(xDayLeft, tableTop);
  ctx.lineTo(xDayLeft, tableBottom);
  ctx.moveTo(xTitleLeft, tableTop);
  ctx.lineTo(xTitleLeft, tableBottom);
  ctx.stroke();

  // Header bottom separator
  ctx.strokeStyle = INK.black;
  ctx.lineWidth = boldLine;
  ctx.beginPath();
  ctx.moveTo(tableLeft, tableTop + theadH);
  ctx.lineTo(tableRight, tableTop + theadH);
  ctx.stroke();

  if (template === 'classic') {
    // Second fine line below header rule
    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(tableLeft, tableTop + theadH + 1.1 * MM_TO_PX);
    ctx.lineTo(tableRight, tableTop + theadH + 1.1 * MM_TO_PX);
    ctx.stroke();

    // Inner + Outer double rectangle frame
    ctx.lineWidth = thinLine;
    ctx.strokeRect(tableLeft, tableTop, tableWidth, tableHeight);
    ctx.lineWidth = boldLine;
    ctx.strokeRect(
      contentLeft,
      cursorY,
      contentWidth,
      contentBottom - cursorY
    );
  } else if (template === 'minimal') {
    // Open sides: strong top & bottom booktabs rules ONLY
    ctx.lineWidth = boldLine;
    ctx.beginPath();
    ctx.moveTo(tableLeft, tableTop);
    ctx.lineTo(tableRight, tableTop);
    ctx.moveTo(tableLeft, tableBottom);
    ctx.lineTo(tableRight, tableBottom);
    ctx.stroke();
  } else {
    // 'grid' & 'framed': crisp outer rectangle
    ctx.lineWidth = boldLine;
    ctx.strokeRect(tableLeft, tableTop, tableWidth, tableHeight);
  }

  // Quiet footer inside 'framed' template
  if (template === 'framed') {
    const footerY = contentBottom + footerReserve * 0.56;
    ctx.font = `700 ${11 * PT_TO_PX}px ${FONT_FAMILY}`;
    ctx.fillStyle = INK.muted;
    ctx.textAlign = 'right';
    ctx.fillText('أجندة اليوم — جدول الالتزامات الأسبوعية', contentRight, footerY);
    ctx.textAlign = 'left';
    ctx.fillText('صفحة ١ من ١', contentLeft, footerY);
  }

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
  const offsets: number[] = [0];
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

  pushText('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  offsets.push(currentOffset);
  pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets.push(currentOffset);
  pushText('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  offsets.push(currentOffset);
  pushText(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_WIDTH_PT} ${A4_HEIGHT_PT}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  offsets.push(currentOffset);
  pushText(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushText('\nendstream\nendobj\n');

  const contentStream = `q\n${A4_WIDTH_PT} 0 0 ${A4_HEIGHT_PT} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = encoder.encode(contentStream);
  offsets.push(currentOffset);
  pushText(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
  pushBytes(contentBytes);
  pushText('endstream\nendobj\n');

  const xrefOffset = currentOffset;
  pushText(`xref\n0 ${offsets.length}\n`);
  pushText('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i += 1) {
    pushText(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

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
 * Generates the 1-page A4 PDF file in the selected ink-saving template
 * and triggers an immediate download.
 */
export async function downloadWeeklyCommitmentsPdf(
  weekStartSaturday: string,
  dayGroups: WeekDayGroup[],
  template: WeeklyPdfTemplateId = 'classic'
): Promise<{ fileName: string }> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const canvas = renderScheduleToCanvas(weekStartSaturday, dayGroups, template);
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
    window.setTimeout(() => {
      URL.revokeObjectURL(blobUrl);
    }, 60_000);
  }

  return { fileName };
}
