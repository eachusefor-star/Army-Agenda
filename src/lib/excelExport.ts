import type ExcelJS from 'exceljs';
import { formatCairoTime } from '../shared/cairoTime';
import {
  getMemberName,
  NOTE_TYPE_META,
  STATUS_META,
  type ExportDataResponse,
  type TaskLogItem,
  type TaskStatus,
} from '../shared/types';

export interface ExportSections {
  dean: boolean;
  daily: boolean;
  notes: boolean;
}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0F6B63' },
};

const ALT_ROW_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF7F4EE' },
};

const BORDER_STYLE: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFE6E0D4' } },
  bottom: { style: 'thin', color: { argb: 'FFE6E0D4' } },
  left: { style: 'thin', color: { argb: 'FFE6E0D4' } },
  right: { style: 'thin', color: { argb: 'FFE6E0D4' } },
};

function styleWorksheet(sheet: ExcelJS.Worksheet, columnCount: number): void {
  // RTL sheet view + frozen header row
  sheet.views = [{ rightToLeft: true, state: 'frozen', ySplit: 1 }];

  const headerRow = sheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = {
      name: 'Cairo',
      size: 11,
      bold: true,
      color: { argb: 'FFFFFFFF' },
    };
    cell.alignment = {
      horizontal: 'right',
      vertical: 'middle',
      wrapText: true,
    };
    cell.border = BORDER_STYLE;
  });

  // Enable autofilter across full header row
  const lastColLetter = sheet.getColumn(columnCount).letter;
  sheet.autoFilter = {
    from: 'A1',
    to: `${lastColLetter}${Math.max(1, sheet.rowCount)}`,
  };

  // Style data rows
  for (let rowIdx = 2; rowIdx <= sheet.rowCount; rowIdx++) {
    const row = sheet.getRow(rowIdx);
    row.height = 24;
    const isAlt = rowIdx % 2 === 1;
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = {
        name: 'IBM Plex Sans Arabic',
        size: 10.5,
        color: { argb: 'FF1B2A2F' },
      };
      cell.alignment = {
        horizontal: 'right',
        vertical: 'middle',
        wrapText: true,
      };
      if (isAlt) {
        cell.fill = ALT_ROW_FILL;
      }
      cell.border = BORDER_STYLE;
    });
  }
}

function populateTaskSheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  items: TaskLogItem[],
  members: ExportDataResponse['members']
): void {
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = [
    { header: 'التاريخ', key: 'date', width: 15 },
    { header: 'المهمة', key: 'task', width: 46 },
    { header: 'المسؤول', key: 'owner', width: 16 },
    { header: 'الحالة', key: 'status', width: 13 },
    { header: 'نفّذها', key: 'doneBy', width: 16 },
    { header: 'وقت الإنجاز (القاهرة)', key: 'doneAt', width: 20 },
  ];

  for (const item of items) {
    const row = sheet.addRow({
      date: item.log_date,
      task: item.title_snapshot,
      owner: item.is_general ? 'عامة' : getMemberName(item.owner_id, members),
      status: STATUS_META[item.status].label,
      doneBy: item.done_by ? getMemberName(item.done_by, members) : '—',
      doneAt: item.done_at ? formatCairoTime(item.done_at) : '—',
    });

    // Subtle semantic text color on status column
    const statusCell = row.getCell('status');
    const colorMap: Record<TaskStatus, string> = {
      todo: 'FFB7791F',
      doing: 'FF2563A8',
      done: 'FF1E8E5A',
      cancelled: 'FF64748B',
    };
    statusCell.font = {
      name: 'Cairo',
      size: 10.5,
      bold: true,
      color: { argb: colorMap[item.status] },
    };
  }

  styleWorksheet(sheet, 6);
}

export async function generateAgendaExcel(
  data: ExportDataResponse,
  sections: ExportSections
): Promise<void> {
  const excelModule = await import('exceljs');
  const ExcelJS = excelModule.default ?? excelModule;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'أجندة اليوم';
  workbook.created = new Date();

  const deanLogs = data.logs.filter((l) => l.list === 'dean');
  const dailyLogs = data.logs.filter((l) => l.list === 'daily');

  // 1. Summary Sheet ("ملخص")
  const summarySheet = workbook.addWorksheet('ملخص');
  summarySheet.columns = [
    { header: 'التاريخ', key: 'date', width: 16 },
    { header: 'استقبال العميد — الكل', key: 'deanTotal', width: 20 },
    { header: 'استقبال العميد — خلص', key: 'deanDone', width: 20 },
    { header: 'نسبة استقبال العميد', key: 'deanPct', width: 18 },
    { header: 'المهام اليومية — الكل', key: 'dailyTotal', width: 20 },
    { header: 'المهام اليومية — خلص', key: 'dailyDone', width: 20 },
    { header: 'نسبة المهام اليومية', key: 'dailyPct', width: 18 },
    { header: 'إجمالي الإنجاز', key: 'overallPct', width: 16 },
  ];

  const datesSet = new Set<string>();
  data.logs.forEach((l) => datesSet.add(l.log_date));
  const sortedDates = Array.from(datesSet).sort((a, b) => (a < b ? 1 : -1));

  for (const date of sortedDates) {
    const dayDean = sections.dean ? deanLogs.filter((l) => l.log_date === date) : [];
    const dayDaily = sections.daily ? dailyLogs.filter((l) => l.log_date === date) : [];

    const deanTotal = dayDean.length;
    const deanDone = dayDean.filter((l) => l.status === 'done').length;
    const deanPct = deanTotal > 0 ? Math.round((deanDone / deanTotal) * 100) : 0;

    const dailyTotal = dayDaily.length;
    const dailyDone = dayDaily.filter((l) => l.status === 'done').length;
    const dailyPct = dailyTotal > 0 ? Math.round((dailyDone / dailyTotal) * 100) : 0;

    const combinedTotal = deanTotal + dailyTotal;
    const combinedDone = deanDone + dailyDone;
    const overallPct = combinedTotal > 0 ? Math.round((combinedDone / combinedTotal) * 100) : 0;

    summarySheet.addRow({
      date,
      deanTotal: sections.dean ? deanTotal : '—',
      deanDone: sections.dean ? deanDone : '—',
      deanPct: sections.dean ? `${deanPct}%` : '—',
      dailyTotal: sections.daily ? dailyTotal : '—',
      dailyDone: sections.daily ? dailyDone : '—',
      dailyPct: sections.daily ? `${dailyPct}%` : '—',
      overallPct: combinedTotal > 0 ? `${overallPct}%` : '—',
    });
  }
  styleWorksheet(summarySheet, 8);

  // 2. Dean Reception Sheet
  if (sections.dean) {
    populateTaskSheet(workbook, 'استقبال العميد', deanLogs, data.members);
  }

  // 3. Daily Tasks Sheet
  if (sections.daily) {
    populateTaskSheet(workbook, 'المهام اليومية', dailyLogs, data.members);
  }

  // 4. Notes Sheet
  if (sections.notes) {
    const notesSheet = workbook.addWorksheet('الملاحظات');
    notesSheet.columns = [
      { header: 'التاريخ', key: 'date', width: 15 },
      { header: 'الملاحظة', key: 'body', width: 52 },
      { header: 'النوع', key: 'type', width: 14 },
      { header: 'الحالة', key: 'status', width: 13 },
      { header: 'أضافها', key: 'createdBy', width: 16 },
      { header: 'وقت الإنجاز (القاهرة)', key: 'doneAt', width: 20 },
    ];

    for (const note of data.notes) {
      notesSheet.addRow({
        date: note.note_date || note.created_at.slice(0, 10),
        body: note.body,
        type: note.type ? NOTE_TYPE_META[note.type].label : 'بدون نوع',
        status: note.is_done ? 'خلص' : 'مفتوحة',
        createdBy: note.created_by ? getMemberName(note.created_by, data.members) : '—',
        doneAt: note.done_at ? formatCairoTime(note.done_at) : '—',
      });
    }
    styleWorksheet(notesSheet, 6);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `أجندة-اليوم-${data.from}-إلى-${data.to}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
