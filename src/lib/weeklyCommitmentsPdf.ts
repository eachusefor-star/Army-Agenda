import {
  formatMilitaryTimeArabic,
  formatPdfFileName,
  formatPdfPeriodLine,
  type WeekDayGroup,
} from '../shared/weeklyCommitments';
import {
  DEFAULT_WEEKLY_PDF_OPTIONS,
  computeBalancedRowHeightPx,
  expandDayGroupsForPdf,
  type WeeklyPdfFontSize,
  type WeeklyPdfLineSpacing,
  type WeeklyPdfOptions,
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
 * 4. framed    — الجدول الرسمي (Microsoft Word double-line table with underlined header & ruled blank rows)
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

const FONT_SIZE_SCALE: Record<
  WeeklyPdfFontSize,
  { bodyPt: number; timePt: number; dayNamePt: number; dayDatePt: number; thPt: number }
> = {
  compact: { bodyPt: 16.5, timePt: 17.5, dayNamePt: 18, dayDatePt: 14.5, thPt: 18 },
  normal: { bodyPt: 19, timePt: 20, dayNamePt: 20, dayDatePt: 15.5, thPt: 19.5 },
  large: { bodyPt: 21, timePt: 21.5, dayNamePt: 21.5, dayDatePt: 16.5, thPt: 20.5 },
};

const LINE_HEIGHT_MULTIPLIER: Record<WeeklyPdfLineSpacing, number> = {
  tight: 1.18,
  normal: 1.32,
  relaxed: 1.48,
};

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

/**
 * Splits text strictly on explicit user line breaks (`\n`) so pressing Enter in the editor
 * creates the exact same stacked line breaks in the downloaded PDF, while wrapping lines
 * that exceed `maxWidth` cleanly by word boundary.
 */
function wrapArabicText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmedPara = para.trim();
    if (!trimmedPara) {
      // Preserve intentional blank lines between user paragraphs
      lines.push('');
      continue;
    }

    const words = trimmedPara.split(/\s+/).filter(Boolean);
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

function drawCenteredUnderlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  midY: number,
  fontSizePx: number,
  lineWidthPx: number
): void {
  ctx.textAlign = 'center';
  ctx.fillText(text, centerX, midY);
  const measuredW = ctx.measureText(text).width;
  const underlineY = midY + fontSizePx * 0.44;
  ctx.save();
  ctx.strokeStyle = INK.black;
  ctx.lineWidth = lineWidthPx;
  ctx.beginPath();
  ctx.moveTo(centerX - measuredW / 2, underlineY);
  ctx.lineTo(centerX + measuredW / 2, underlineY);
  ctx.stroke();
  ctx.restore();
}

function renderScheduleToCanvas(
  weekStartSaturday: string,
  dayGroups: WeekDayGroup[],
  template: WeeklyPdfTemplateId,
  pdfOptions: WeeklyPdfOptions = DEFAULT_WEEKLY_PDF_OPTIONS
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
  const contentLeft = marginPx;
  const contentRight = widthPx - marginPx;
  const contentWidth = contentRight - contentLeft;
  const bottomReserve = template === 'classic' ? 4.8 * MM_TO_PX : 0;
  const contentBottom = heightPx - marginPx - bottomReserve;

  const sizePreset = FONT_SIZE_SCALE[pdfOptions.fontSize] ?? FONT_SIZE_SCALE.normal;
  const lineMultiplier =
    LINE_HEIGHT_MULTIPLIER[pdfOptions.lineSpacing] ?? LINE_HEIGHT_MULTIPLIER.normal;

  const titlePt =
    template === 'strips' ? 23.5 : template === 'framed' ? 22 : template === 'editorial' ? 25 : 26;
  const periodPt =
    template === 'strips' ? 13.5 : template === 'framed' ? 17 : template === 'editorial' ? 15.5 : 16;

  const titleFont = `700 ${titlePt * PT_TO_PX}px ${FONT_FAMILY}`;
  const periodFont = `700 ${periodPt * PT_TO_PX}px ${FONT_FAMILY}`;
  const thFont = `700 ${(template === 'strips' ? Math.max(17, sizePreset.thPt - 0.5) : sizePreset.thPt) * PT_TO_PX}px ${FONT_FAMILY}`;
  const dayNameFont = `700 ${sizePreset.dayNamePt * PT_TO_PX}px ${FONT_FAMILY}`;
  const dayDateFont = `700 ${sizePreset.dayDatePt * PT_TO_PX}px ${FONT_FAMILY}`;
  const bodyTitleFont = `700 ${sizePreset.bodyPt * PT_TO_PX}px ${FONT_FAMILY}`;
  const bodyTimeFont = `700 ${sizePreset.timePt * PT_TO_PX}px ${FONT_FAMILY}`;

  const isTitleCentered = pdfOptions.textAlign === 'center';

  // ---------------------------------------------------------------------------
  // 1. Header (Distinct per template, 100% pure white background)
  // ---------------------------------------------------------------------------
  const centerX = (contentLeft + contentRight) / 2;
  let cursorY = marginPx;
  const periodText = formatPdfPeriodLine(weekStartSaturday);

  if (template === 'editorial') {
    const padY = 3.2 * MM_TO_PX;
    const titleLineH = titlePt * PT_TO_PX * 1.22;
    const periodLineH = periodPt * PT_TO_PX * 1.25;
    const midGap = 1.6 * MM_TO_PX;
    const boxTop = cursorY;
    const boxH = padY + titleLineH + midGap + periodLineH + padY;

    const cW = 6.5 * MM_TO_PX;
    const cH = 4.5 * MM_TO_PX;
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = boldLine;
    ctx.beginPath();
    ctx.moveTo(contentRight - cW, boxTop);
    ctx.lineTo(contentRight, boxTop);
    ctx.lineTo(contentRight, boxTop + cH);
    ctx.moveTo(contentLeft + cW, boxTop);
    ctx.lineTo(contentLeft, boxTop);
    ctx.lineTo(contentLeft, boxTop + cH);
    ctx.stroke();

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

    const periodW = ctx.measureText(periodText).width;
    const dashGap = 4 * MM_TO_PX;
    const dashLen = 16 * MM_TO_PX;
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(centerX + periodW / 2 + dashGap, periodMidY);
    ctx.lineTo(
      Math.min(contentRight - 8 * MM_TO_PX, centerX + periodW / 2 + dashGap + dashLen),
      periodMidY
    );
    ctx.moveTo(centerX - periodW / 2 - dashGap, periodMidY);
    ctx.lineTo(
      Math.max(contentLeft + 8 * MM_TO_PX, centerX - periodW / 2 - dashGap - dashLen),
      periodMidY
    );
    ctx.stroke();

    cursorY = boxTop + boxH + 4 * MM_TO_PX;
  } else if (template === 'strips') {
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
    // Template 4: Official Microsoft Word Underlined Two-Line Header
    const titleFontPx = titlePt * PT_TO_PX;
    const periodFontPx = periodPt * PT_TO_PX;
    const titleLineH = titleFontPx * 1.26;
    const periodLineH = periodFontPx * 1.3;

    ctx.font = titleFont;
    ctx.fillStyle = INK.black;
    drawCenteredUnderlinedText(
      ctx,
      'جدول الالتزامات الأسبوعية',
      centerX,
      cursorY + titleLineH * 0.5,
      titleFontPx,
      Math.max(2.6, 1.45 * pxScale)
    );
    cursorY += titleLineH + 2.2 * MM_TO_PX;

    ctx.font = periodFont;
    ctx.fillStyle = INK.black;
    drawCenteredUnderlinedText(
      ctx,
      periodText,
      centerX,
      cursorY + periodLineH * 0.5,
      periodFontPx,
      Math.max(2.2, 1.2 * pxScale)
    );
    cursorY += periodLineH + 4.0 * MM_TO_PX;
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
  const wordDoubleHalfGap = 0.52 * MM_TO_PX; // half distance between the two parallel lines in Template 4
  const frameInset = template === 'framed' ? wordDoubleHalfGap : outerDoubleGap;

  const tableLeft = contentLeft + frameInset;
  const tableRight = contentRight - frameInset;
  const tableWidth = tableRight - tableLeft;
  const tableTop = cursorY + frameInset;
  const tableBottom = contentBottom - frameInset;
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

  const theadH = (template === 'strips' || template === 'framed' ? 11.5 : 13.5) * MM_TO_PX;
  const stripsHeadGap = template === 'strips' ? 2.6 * MM_TO_PX : 0;
  const stripsCardGap = template === 'strips' ? 2.3 * MM_TO_PX : 0;
  const stripsTotalGaps =
    template === 'strips' ? stripsHeadGap + Math.max(0, dayGroups.length - 1) * stripsCardGap : 0;

  const availableBodyH = Math.max(100, tableHeight - theadH - stripsTotalGaps);

  // ---------------------------------------------------------------------------
  // 3. Expand slots (blank writing rows for Template 4 when enabled) & measure rows
  // ---------------------------------------------------------------------------
  const includeBlankRows = template === 'framed' && pdfOptions.showBlankRows;
  const { days: expandedDays } = expandDayGroupsForPdf(dayGroups, includeBlankRows);

  const titlePadX = 3.4 * MM_TO_PX;
  const rowPadY = (template === 'framed' ? 1.3 : template === 'strips' ? 1.8 : 2.0) * MM_TO_PX;
  const bodyLineH = sizePreset.bodyPt * PT_TO_PX * lineMultiplier;
  const dayNameLineH = sizePreset.dayNamePt * PT_TO_PX * 1.2;
  const dayDateLineH = sizePreset.dayDatePt * PT_TO_PX * 1.18;
  const dayGapPx = (template === 'editorial' ? 2.2 : 1.0) * MM_TO_PX;
  const minDayCellH = dayNameLineH + dayGapPx + dayDateLineH + 3.0 * MM_TO_PX;
  const maxTitleTextW = titleColW - titlePadX * 2;
  const minBlankRowH = Math.max(bodyLineH * 0.95, 7.5 * MM_TO_PX);

  ctx.font = bodyTitleFont;
  const rows: RenderRow[] = [];

  for (const { group, slots } of expandedDays) {
    const dayRows: RenderRow[] = slots.map((item, idx) => {
      if (!item) {
        return {
          dayIndex: group.day.index,
          isFirstOfDay: idx === 0,
          rowSpan: slots.length,
          weekdayName: group.day.weekdayName,
          slashDate: group.day.slashDate,
          titleLines: [],
          timeText: '',
          naturalHeightPx: minBlankRowH,
        };
      }
      const wrapped = wrapArabicText(ctx, item.title, maxTitleTextW);
      const lineCount = Math.max(1, wrapped.length);
      const contentH = lineCount * bodyLineH + rowPadY * 2;
      return {
        dayIndex: group.day.index,
        isFirstOfDay: idx === 0,
        rowSpan: slots.length,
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

  const drawTitleLines = (lines: string[], topY: number, rowH: number) => {
    if (lines.length === 0) return;
    ctx.font = bodyTitleFont;
    ctx.fillStyle = INK.black;
    const titleDrawX = isTitleCentered ? (xTitleLeft + xTitleRight) / 2 : xTitleRight - titlePadX;
    ctx.textAlign = isTitleCentered ? 'center' : 'right';
    const blockH = lines.length * bodyLineH;
    const startY = topY + (rowH - blockH) / 2 + bodyLineH / 2;
    for (let li = 0; li < lines.length; li += 1) {
      if (!lines[li]) continue;
      ctx.fillText(lines[li], titleDrawX, startY + li * bodyLineH);
    }
  };

  // ---------------------------------------------------------------------------
  // 4A. Template 3 ('strips'): Standalone Header Strip + 7 Framed White Day Cards
  // ---------------------------------------------------------------------------
  if (template === 'strips') {
    const cardRadius = 2 * MM_TO_PX;
    const doubleDivOffset = 0.8 * MM_TO_PX;

    ctx.strokeStyle = INK.black;
    ctx.lineWidth = boldLine;
    traceRoundedRect(ctx, tableLeft, tableTop, tableWidth, theadH, cardRadius);
    ctx.stroke();

    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(xDayLeft - doubleDivOffset, tableTop);
    ctx.lineTo(xDayLeft - doubleDivOffset, tableTop + theadH);
    ctx.moveTo(xDayLeft + doubleDivOffset, tableTop);
    ctx.lineTo(xDayLeft + doubleDivOffset, tableTop + theadH);
    ctx.moveTo(xTitleLeft, tableTop);
    ctx.lineTo(xTitleLeft, tableTop + theadH);
    ctx.stroke();

    ctx.font = thFont;
    ctx.fillStyle = INK.black;
    const thMidY = tableTop + theadH / 2;
    ctx.textAlign = 'center';
    ctx.fillText('اليوم', (xDayLeft + xDayRight) / 2, thMidY);
    ctx.textAlign = isTitleCentered ? 'center' : 'right';
    ctx.fillText(
      'الالتزام',
      isTitleCentered ? (xTitleLeft + xTitleRight) / 2 : xTitleRight - titlePadX,
      thMidY
    );
    ctx.textAlign = 'center';
    ctx.fillText('التوقيت', (xTimeLeft + xTimeRight) / 2, thMidY);

    let cardY = tableTop + theadH + stripsHeadGap;
    let rowIdx = 0;

    for (let d = 0; d < expandedDays.length; d += 1) {
      const { group, slots } = expandedDays[d];
      const count = slots.length;
      let cardH = 0;
      for (let k = 0; k < count && rowIdx + k < rowHeights.length; k += 1) {
        cardH += rowHeights[rowIdx + k];
      }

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

        drawTitleLines(row.titleLines, subY, rowH);

        if (row.timeText) {
          ctx.font = bodyTimeFont;
          ctx.fillStyle = INK.black;
          ctx.textAlign = 'center';
          ctx.fillText(row.timeText, (xTimeLeft + xTimeRight) / 2, subY + rowH / 2);
        }

        subY += rowH;
      }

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
  // 4B. Template 4 ('framed'): Official Word Double-Line Table
  // ---------------------------------------------------------------------------
  if (template === 'framed') {
    const dOff = wordDoubleHalfGap;
    const doubleStrokeW = Math.max(1.8, 0.95 * pxScale);
    const singleStrokeW = Math.max(1.8, 1.05 * pxScale);

    // Draw Header Labels
    ctx.font = thFont;
    ctx.fillStyle = INK.black;
    const thMidY = tableTop + theadH / 2;

    ctx.textAlign = 'center';
    ctx.fillText('اليوم', (xDayLeft + xDayRight) / 2, thMidY);
    ctx.textAlign = isTitleCentered ? 'center' : 'right';
    ctx.fillText(
      'الالتزام',
      isTitleCentered ? (xTitleLeft + xTitleRight) / 2 : xTitleRight - titlePadX,
      thMidY
    );
    ctx.textAlign = 'center';
    ctx.fillText('التوقيت', (xTimeLeft + xTimeRight) / 2, thMidY);

    // Draw Row Contents & Internal Single Lines
    let rowY = tableTop + theadH;
    const rowTops: number[] = [];
    const daySeparatorYs: number[] = [];

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const rowH = rowHeights[i];
      rowTops.push(rowY);

      if (i > 0) {
        if (row.isFirstOfDay) {
          daySeparatorYs.push(rowY);
        } else {
          // Crisp single solid black sub-row divider across التوقيت and الالتزام ONLY
          ctx.strokeStyle = INK.black;
          ctx.lineWidth = singleStrokeW;
          ctx.beginPath();
          ctx.moveTo(tableLeft + dOff, rowY);
          ctx.lineTo(xTitleLeft - dOff, rowY);
          ctx.moveTo(xTitleLeft + dOff, rowY);
          ctx.lineTo(xDayLeft - dOff, rowY);
          ctx.stroke();
        }
      }

      drawTitleLines(row.titleLines, rowY, rowH);

      if (row.timeText) {
        ctx.font = bodyTimeFont;
        ctx.fillStyle = INK.black;
        ctx.textAlign = 'center';
        ctx.fillText(row.timeText, (xTimeLeft + xTimeRight) / 2, rowY + rowH / 2);
      }

      rowY += rowH;
    }

    // Draw Merged Day Cells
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

      ctx.font = dayDateFont;
      ctx.fillStyle = INK.black;
      ctx.fillText(
        row.slashDate,
        dayCenterX,
        labelStartY + dayNameLineH + dayGapPx + dayDateLineH / 2
      );
    }

    // Draw Crisp Word Double-Line Grid:
    // Helper to clear white channel between double lines at intersections
    const drawWordDoubleH = (y: number) => {
      ctx.strokeStyle = INK.black;
      ctx.lineWidth = doubleStrokeW;
      ctx.beginPath();
      ctx.moveTo(tableLeft + dOff, y - dOff);
      ctx.lineTo(tableRight - dOff, y - dOff);
      ctx.moveTo(tableLeft + dOff, y + dOff);
      ctx.lineTo(tableRight - dOff, y + dOff);
      ctx.stroke();
    };

    const drawWordDoubleV = (x: number) => {
      ctx.strokeStyle = INK.black;
      ctx.lineWidth = doubleStrokeW;
      ctx.beginPath();
      ctx.moveTo(x - dOff, tableTop + dOff);
      ctx.lineTo(x - dOff, tableBottom - dOff);
      ctx.moveTo(x + dOff, tableTop + dOff);
      ctx.lineTo(x + dOff, tableBottom - dOff);
      ctx.stroke();
    };

    // 1. Horizontal double lines (header bottom + between every pair of days)
    const allDoubleHorizontalYs = [tableTop + theadH, ...daySeparatorYs];
    for (const y of allDoubleHorizontalYs) {
      drawWordDoubleH(y);
    }

    // 2. Vertical double column dividers (اليوم | الالتزام | التوقيت)
    const doubleVerticalXs = [xTitleLeft, xDayLeft];
    for (const x of doubleVerticalXs) {
      drawWordDoubleV(x);
    }

    // 3. Clean white cross-channels at double-line intersections (authentic Word border joins)
    ctx.fillStyle = INK.pageBg;
    const clearInner = Math.max(1, dOff * 2 - doubleStrokeW);
    for (const y of allDoubleHorizontalYs) {
      for (const x of doubleVerticalXs) {
        ctx.fillRect(x - clearInner / 2, y - clearInner / 2, clearInner, clearInner);
      }
      // Also keep vertical channel clean along double H lines
      for (const x of doubleVerticalXs) {
        ctx.fillRect(x - clearInner / 2, y - dOff - doubleStrokeW * 0.1, clearInner, dOff * 2 + doubleStrokeW * 0.2);
      }
      ctx.fillRect(tableLeft + dOff, y - clearInner / 2, tableWidth - dOff * 2, clearInner);
    }
    for (const x of doubleVerticalXs) {
      ctx.fillRect(x - clearInner / 2, tableTop + dOff, clearInner, tableHeight - dOff * 2);
    }

    // 4. Outer double perimeter rectangle (outermost + innermost parallel black borders)
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = doubleStrokeW;
    ctx.strokeRect(
      tableLeft - dOff,
      tableTop - dOff,
      tableWidth + dOff * 2,
      tableHeight + dOff * 2
    );
    ctx.strokeRect(
      tableLeft + dOff,
      tableTop + dOff,
      tableWidth - dOff * 2,
      tableHeight - dOff * 2
    );

    return canvas;
  }

  // ---------------------------------------------------------------------------
  // 4C. Standard Table Templates ('classic' | 'editorial')
  // ---------------------------------------------------------------------------
  const isEditorial = template === 'editorial';
  const editorialRadius = 3.5 * MM_TO_PX;

  if (isEditorial) {
    ctx.save();
    traceRoundedRect(ctx, tableLeft, tableTop, tableWidth, tableHeight, editorialRadius);
    ctx.clip();
  }

  ctx.font = thFont;
  ctx.fillStyle = INK.black;
  const thMidY = tableTop + theadH / 2;

  ctx.textAlign = 'center';
  ctx.fillText('اليوم', (xDayLeft + xDayRight) / 2, thMidY);

  ctx.textAlign = isTitleCentered ? 'center' : 'right';
  ctx.fillText(
    'الالتزام',
    isTitleCentered ? (xTitleLeft + xTitleRight) / 2 : xTitleRight - titlePadX,
    thMidY
  );

  ctx.textAlign = 'center';
  ctx.fillText('التوقيت', (xTimeLeft + xTimeRight) / 2, thMidY);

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
        } else {
          ctx.setLineDash([1.6 * pxScale, 2.5 * pxScale]);
        }
        ctx.beginPath();
        ctx.moveTo(tableLeft, rowY);
        ctx.lineTo(xDayLeft, rowY);
        ctx.stroke();
        ctx.restore();
      }
    }

    drawTitleLines(row.titleLines, rowY, rowH);

    if (row.timeText) {
      const timeCx = (xTimeLeft + xTimeRight) / 2;
      const timeCy = rowY + rowH / 2;
      ctx.font = bodyTimeFont;

      if (isEditorial) {
        const textW = ctx.measureText(row.timeText).width;
        const boxW = Math.min(timeColW - 4 * MM_TO_PX, textW + 5.2 * MM_TO_PX);
        const boxH = Math.min(rowH - 3 * MM_TO_PX, sizePreset.timePt * PT_TO_PX * 1.38);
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
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = boldLine;
    traceRoundedRect(ctx, tableLeft, tableTop, tableWidth, tableHeight, editorialRadius);
    ctx.stroke();
  } else {
    // 'classic'
    ctx.lineWidth = thinLine;
    ctx.beginPath();
    ctx.moveTo(tableLeft, tableTop + theadH + 1.1 * MM_TO_PX);
    ctx.lineTo(tableRight, tableTop + theadH + 1.1 * MM_TO_PX);
    ctx.stroke();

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
 * Generates the 1-page A4 PDF file in the selected ink-saving template & formatting options
 * and triggers an immediate download.
 */
export async function downloadWeeklyCommitmentsPdf(
  weekStartSaturday: string,
  dayGroups: WeekDayGroup[],
  template: WeeklyPdfTemplateId = 'classic',
  pdfOptions: WeeklyPdfOptions = DEFAULT_WEEKLY_PDF_OPTIONS
): Promise<{ fileName: string }> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const canvas = renderScheduleToCanvas(weekStartSaturday, dayGroups, template, pdfOptions);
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
