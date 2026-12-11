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
 * black borders and zero heavy fills to minimize printer ink consumption:
 * 1. classic   — الإطار المزدوج (with symmetrical double-line closing rule at bottom)
 * 2. editorial — اللوحة الملكية (corner brackets, rounded outer frame, crisp boxed times)
 * 3. strips    — البطاقات اليومية (7 separately framed pure-white day blocks + double day divider)
 * 4. framed    — الوثيقة المؤطّرة (full-page formal frame + decree header + quiet footer)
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
} as const;

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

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
  const thinLine = Math.max(1.4, 0.9 * pxScale);
  const stdLine = Math.max(2.2, 1.35 * pxScale);
  const boldLine = Math.max(3.6, 2.0 * pxScale);

  const marginPx = 10 * MM_TO_PX;
  const frameInset = template === 'framed' ? 4.5 * MM_TO_PX : 0;

  // Template 4 ('framed'): crisp full-page outer frame + inset corner ticks
  if (template === 'framed') {
    const outerX = marginPx;
    const outerY = marginPx;
    const outerW = widthPx - marginPx * 2;
    const outerH = heightPx - marginPx * 2;
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = stdLine;
    ctx.strokeRect(outerX, outerY, outerW, outerH);

    const tick = 3.5 * MM_TO_PX;
    const gap = 1.4 * MM_TO_PX;
    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(outerX + gap, outerY + gap + tick);
    ctx.lineTo(outerX + gap, outerY + gap);
    ctx.lineTo(outerX + gap + tick, outerY + gap);

    ctx.moveTo(outerX + outerW - gap - tick, outerY + gap);
    ctx.lineTo(outerX + outerW - gap, outerY + gap);
    ctx.lineTo(outerX + outerW - gap, outerY + gap + tick);

    ctx.moveTo(outerX + gap, outerY + outerH - gap - tick);
    ctx.lineTo(outerX + gap, outerY + outerH - gap);
    ctx.lineTo(outerX + gap + tick, outerY + outerH - gap);

    ctx.moveTo(outerX + outerW - gap - tick, outerY + outerH - gap);
    ctx.lineTo(outerX + outerW - gap, outerY + outerH - gap);
    ctx.lineTo(outerX + outerW - gap, outerY + outerH - gap - tick);
    ctx.stroke();
  }

  const contentLeft = marginPx + frameInset;
  const contentRight = widthPx - marginPx - frameInset;
  const contentWidth = contentRight - contentLeft;
  const bottomReserve =
    template === 'framed'
      ? 7.5 * MM_TO_PX
      : template === 'classic'
        ? 4.8 * MM_TO_PX
        : 0;
  const contentBottom = heightPx - marginPx - frameInset - bottomReserve;

  const titlePt =
    template === 'strips' ? 23.5 : template === 'framed' ? 24 : template === 'editorial' ? 25 : 26;
  const periodPt =
    template === 'strips' ? 13.5 : template === 'framed' ? 15 : template === 'editorial' ? 15.5 : 16;

  const titleFont = `700 ${titlePt * PT_TO_PX}px ${FONT_FAMILY}`;
  const periodFont = `700 ${periodPt * PT_TO_PX}px ${FONT_FAMILY}`;
  const thFont = `700 ${(template === 'strips' ? 19 : 20) * PT_TO_PX}px ${FONT_FAMILY}`;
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

  if (template === 'editorial') {
    // Architectural corner-bracketed centered masthead + flanked period line
    const padY = 3.2 * MM_TO_PX;
    const titleLineH = titlePt * PT_TO_PX * 1.22;
    const periodLineH = periodPt * PT_TO_PX * 1.25;
    const midGap = 1.6 * MM_TO_PX;
    const boxTop = cursorY;
    const boxH = padY + titleLineH + midGap + periodLineH + padY;

    const cW = 6.5 * MM_TO_PX;
    const cH = 4.5 * MM_TO_PX;
    ctx.strokeStyle = INK.black;
    // Top corners (bold)
    ctx.lineWidth = boldLine;
    ctx.beginPath();
    ctx.moveTo(contentRight - cW, boxTop);
    ctx.lineTo(contentRight, boxTop);
    ctx.lineTo(contentRight, boxTop + cH);
    ctx.moveTo(contentLeft + cW, boxTop);
    ctx.lineTo(contentLeft, boxTop);
    ctx.lineTo(contentLeft, boxTop + cH);
    ctx.stroke();

    // Bottom corners (standard)
    ctx.lineWidth = stdLine;
    ctx.beginPath();
    ctx.moveTo(contentRight - cW, boxTop + boxH);
    ctx.lineTo(contentRight, boxTop + boxH);
    ctx.lineTo(contentRight, boxTop + boxH - cH);
    ctx.moveTo(contentLeft + cW, boxTop + boxH);
    ctx.lineTo(contentLeft, boxTop + boxH);
    ctx.lineTo(contentLeft, boxTop + boxH - cH);
    ctx.stroke();

    ctx.font = titleFont;
    ctx.fillStyle = INK.black;
    ctx.textAlign = 'center';
    ctx.fillText('جدول الالتزامات الأسبوعية', centerX, boxTop + padY + titleLineH * 0.5);

    const periodMidY = boxTop + padY + titleLineH + midGap + periodLineH * 0.5;
    ctx.font = periodFont;
    ctx.fillStyle = INK.dark;
    ctx.textAlign = 'center';
    ctx.fillText(periodText, centerX, periodMidY);

    // Flanked horizontal rules beside period text
    const periodW = ctx.measureText(periodText).width;
    const dashGap = 4 * MM_TO_PX;
    const dashLen = 16 * MM_TO_PX;
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(centerX + periodW / 2 + dashGap, periodMidY);
    ctx.lineTo(Math.min(contentRight - 8 * MM_TO_PX, centerX + periodW / 2 + dashGap + dashLen), periodMidY);
    ctx.moveTo(centerX - periodW / 2 - dashGap, periodMidY);
    ctx.lineTo(Math.max(contentLeft + 8 * MM_TO_PX, centerX - periodW / 2 - dashGap - dashLen), periodMidY);
    ctx.stroke();

    cursorY = boxTop + boxH + 4 * MM_TO_PX;
  } else if (template === 'strips') {
    // Split executive masthead: bold title on right, crisp bordered period badge on left
    const rowH = Math.max(titlePt * PT_TO_PX * 1.28, 12.5 * MM_TO_PX);
    const midY = cursorY + rowH / 2;

    ctx.font = titleFont;
    ctx.fillStyle = INK.black;
    ctx.textAlign = 'right';
    ctx.fillText('جدول الالتزامات الأسبوعية', contentRight, midY);

    ctx.font = periodFont;
    const periodW = ctx.measureText(periodText).width;
    const badgePadX = 3.6 * MM_TO_PX;
    const badgeH = periodPt * PT_TO_PX * 1.55;
    const badgeW = periodW + badgePadX * 2;
    const badgeX = contentLeft;
    const badgeY = midY - badgeH / 2;

    ctx.strokeStyle = INK.black;
    ctx.lineWidth = stdLine;
    traceRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 1.8 * MM_TO_PX);
    ctx.stroke();

    ctx.fillStyle = INK.dark;
    ctx.textAlign = 'center';
    ctx.fillText(periodText, badgeX + badgeW / 2, midY);

    cursorY += rowH + 3.6 * MM_TO_PX;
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
    cursorY += periodLineH + 2.4 * MM_TO_PX;

    // Top Double horizontal header underline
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

  const theadH = (template === 'strips' ? 11.5 : 13.5) * MM_TO_PX;
  const stripsHeadGap = template === 'strips' ? 2.6 * MM_TO_PX : 0;
  const stripsCardGap = template === 'strips' ? 2.3 * MM_TO_PX : 0;
  const stripsTotalGaps =
    template === 'strips' ? stripsHeadGap + Math.max(0, dayGroups.length - 1) * stripsCardGap : 0;

  const availableBodyH = Math.max(100, tableHeight - theadH - stripsTotalGaps);

  // ---------------------------------------------------------------------------
  // 3. Measure natural row heights & water-fill to exact 100% page height
  // ---------------------------------------------------------------------------
  const titlePadX = 3.6 * MM_TO_PX;
  const rowPadY = (template === 'strips' ? 1.8 : 2.0) * MM_TO_PX;
  const bodyLineH = 20 * PT_TO_PX * 1.3;
  const dayNameLineH = 21 * PT_TO_PX * 1.2;
  const dayDateLineH = 16 * PT_TO_PX * 1.18;
  const dayGapPx = (template === 'editorial' ? 2.2 : 1.0) * MM_TO_PX;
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
  // 4A. Template 3 ('strips'): Standalone Header Strip + 7 Framed White Day Cards
  // ---------------------------------------------------------------------------
  if (template === 'strips') {
    const cardRadius = 2 * MM_TO_PX;
    const doubleDivOffset = 0.8 * MM_TO_PX;

    // Header strip frame
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = boldLine;
    traceRoundedRect(ctx, tableLeft, tableTop, tableWidth, theadH, cardRadius);
    ctx.stroke();

    // Header strip column dividers (double divider for Day column, crisp single for Time)
    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(xDayLeft - doubleDivOffset, tableTop);
    ctx.lineTo(xDayLeft - doubleDivOffset, tableTop + theadH);
    ctx.moveTo(xDayLeft + doubleDivOffset, tableTop);
    ctx.lineTo(xDayLeft + doubleDivOffset, tableTop + theadH);
    ctx.moveTo(xTitleLeft, tableTop);
    ctx.lineTo(xTitleLeft, tableTop + theadH);
    ctx.stroke();

    // Header strip labels
    ctx.font = thFont;
    ctx.fillStyle = INK.black;
    const thMidY = tableTop + theadH / 2;
    ctx.textAlign = 'center';
    ctx.fillText('اليوم', (xDayLeft + xDayRight) / 2, thMidY);
    ctx.textAlign = 'right';
    ctx.fillText('الالتزام', xTitleRight - titlePadX, thMidY);
    ctx.textAlign = 'center';
    ctx.fillText('التوقيت', (xTimeLeft + xTimeRight) / 2, thMidY);

    // Draw each of the 7 separate Day Cards
    let cardY = tableTop + theadH + stripsHeadGap;
    let rowIdx = 0;

    for (let d = 0; d < dayGroups.length; d += 1) {
      const group = dayGroups[d];
      const count = Math.max(1, group.items.length);
      let cardH = 0;
      for (let k = 0; k < count && rowIdx + k < rowHeights.length; k += 1) {
        cardH += rowHeights[rowIdx + k];
      }

      // Draw card internal rows
      let subY = cardY;
      for (let k = 0; k < count && rowIdx + k < rows.length; k += 1) {
        const row = rows[rowIdx + k];
        const rowH = rowHeights[rowIdx + k];

        if (k > 0) {
          ctx.save();
          ctx.strokeStyle = INK.subLine;
          ctx.lineWidth = thinLine;
          ctx.setLineDash([4 * pxScale, 3 * pxScale]);
          ctx.beginPath();
          ctx.moveTo(tableLeft, subY);
          ctx.lineTo(xDayLeft - doubleDivOffset, subY);
          ctx.stroke();
          ctx.restore();
        }

        if (row.titleLines.length > 0) {
          ctx.font = bodyTitleFont;
          ctx.fillStyle = INK.black;
          ctx.textAlign = 'right';
          const blockH = row.titleLines.length * bodyLineH;
          const startY = subY + (rowH - blockH) / 2 + bodyLineH / 2;
          for (let li = 0; li < row.titleLines.length; li += 1) {
            ctx.fillText(row.titleLines[li], xTitleRight - titlePadX, startY + li * bodyLineH);
          }
        }

        if (row.timeText) {
          ctx.font = bodyTimeFont;
          ctx.fillStyle = INK.black;
          ctx.textAlign = 'center';
          ctx.fillText(row.timeText, (xTimeLeft + xTimeRight) / 2, subY + rowH / 2);
        }

        subY += rowH;
      }

      // Day + Date centered inside the right column of the card
      const dayCenterX = (xDayLeft + doubleDivOffset + xDayRight) / 2;
      const totalLabelH = dayNameLineH + dayGapPx + dayDateLineH;
      const labelStartY = cardY + (cardH - totalLabelH) / 2;

      ctx.textAlign = 'center';
      ctx.font = dayNameFont;
      ctx.fillStyle = INK.black;
      ctx.fillText(group.day.weekdayName, dayCenterX, labelStartY + dayNameLineH / 2);

      ctx.font = dayDateFont;
      ctx.fillStyle = INK.dark;
      ctx.fillText(
        group.day.slashDate,
        dayCenterX,
        labelStartY + dayNameLineH + dayGapPx + dayDateLineH / 2
      );

      // Vertical double divider between Day & Title, and thin divider between Title & Time
      ctx.strokeStyle = INK.black;
      ctx.lineWidth = thinLine;
      ctx.beginPath();
      ctx.moveTo(xDayLeft - doubleDivOffset, cardY);
      ctx.lineTo(xDayLeft - doubleDivOffset, cardY + cardH);
      ctx.moveTo(xDayLeft + doubleDivOffset, cardY);
      ctx.lineTo(xDayLeft + doubleDivOffset, cardY + cardH);
      ctx.stroke();

      ctx.strokeStyle = INK.subLine;
      ctx.lineWidth = thinLine;
      ctx.beginPath();
      ctx.moveTo(xTitleLeft, cardY);
      ctx.lineTo(xTitleLeft, cardY + cardH);
      ctx.stroke();

      // Outer rounded border for this day's card
      ctx.strokeStyle = INK.black;
      ctx.lineWidth = stdLine;
      traceRoundedRect(ctx, tableLeft, cardY, tableWidth, cardH, cardRadius);
      ctx.stroke();

      rowIdx += count;
      cardY += cardH + stripsCardGap;
    }

    return canvas;
  }

  // ---------------------------------------------------------------------------
  // 4B. Standard Table Templates ('classic' | 'editorial' | 'framed')
  // ---------------------------------------------------------------------------
  const isEditorial = template === 'editorial';
  const editorialRadius = 3.5 * MM_TO_PX;

  if (isEditorial) {
    ctx.save();
    traceRoundedRect(ctx, tableLeft, tableTop, tableWidth, tableHeight, editorialRadius);
    ctx.clip();
  }

  // Draw Pure White Table Header Labels (Zero ink fill!)
  ctx.font = thFont;
  ctx.fillStyle = INK.black;
  const thMidY = tableTop + theadH / 2;

  ctx.textAlign = 'center';
  ctx.fillText('اليوم', (xDayLeft + xDayRight) / 2, thMidY);

  ctx.textAlign = 'right';
  ctx.fillText('الالتزام', xTitleRight - titlePadX, thMidY);

  ctx.textAlign = 'center';
  ctx.fillText('التوقيت', (xTimeLeft + xTimeRight) / 2, thMidY);

  // Draw Horizontal Rules & Row Contents (100% white cells!)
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
        ctx.save();
        ctx.strokeStyle = INK.subLine;
        ctx.lineWidth = thinLine;
        if (template === 'classic') {
          ctx.setLineDash([4 * pxScale, 3 * pxScale]);
        } else if (template === 'editorial' || template === 'framed') {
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

    // Military Time (plain for classic/framed; crisp micro-framed box for editorial)
    if (row.timeText) {
      const timeCx = (xTimeLeft + xTimeRight) / 2;
      const timeCy = rowY + rowH / 2;
      ctx.font = bodyTimeFont;

      if (isEditorial) {
        const textW = ctx.measureText(row.timeText).width;
        const boxW = Math.min(timeColW - 4 * MM_TO_PX, textW + 5.2 * MM_TO_PX);
        const boxH = Math.min(rowH - 3 * MM_TO_PX, 21 * PT_TO_PX * 1.38);
        ctx.strokeStyle = INK.black;
        ctx.lineWidth = thinLine;
        traceRoundedRect(ctx, timeCx - boxW / 2, timeCy - boxH / 2, boxW, boxH, 1.5 * MM_TO_PX);
        ctx.stroke();
      }

      ctx.fillStyle = INK.black;
      ctx.textAlign = 'center';
      ctx.fillText(row.timeText, timeCx, timeCy);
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

    if (isEditorial) {
      const sepY = labelStartY + dayNameLineH + dayGapPx * 0.5;
      const sepHalf = 6 * MM_TO_PX;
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

  // Vertical Column Dividers
  ctx.strokeStyle = INK.black;
  ctx.lineWidth = stdLine;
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

  if (isEditorial) {
    ctx.restore();
    // Rounded crisp outer table frame
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = boldLine;
    traceRoundedRect(ctx, tableLeft, tableTop, tableWidth, tableHeight, editorialRadius);
    ctx.stroke();
  } else if (template === 'classic') {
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
    ctx.strokeRect(contentLeft, cursorY, contentWidth, contentBottom - cursorY);

    // Symmetrical Double Closing Line at Bottom (matches top header double line)
    const closeLineY = contentBottom + 3.4 * MM_TO_PX;
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(contentLeft, closeLineY);
    ctx.lineTo(contentRight, closeLineY);
    ctx.stroke();

    ctx.lineWidth = boldLine;
    ctx.beginPath();
    ctx.moveTo(contentLeft, closeLineY + 1.3 * MM_TO_PX);
    ctx.lineTo(contentRight, closeLineY + 1.3 * MM_TO_PX);
    ctx.stroke();
  } else {
    // 'framed': crisp outer rectangle + quiet footer
    ctx.lineWidth = boldLine;
    ctx.strokeRect(tableLeft, tableTop, tableWidth, tableHeight);

    const footerY = contentBottom + bottomReserve * 0.56;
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
