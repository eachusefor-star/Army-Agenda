import {
  formatArabicFullDate,
  formatCairoTime,
  toArabicNumber,
} from '../shared/cairoTime';
import { useStatusLabels } from '../shared/statusLabels';
import { getMemberName, type TaskLogItem } from '../shared/types';

interface PrintableDayReportProps {
  date: string;
  dean: TaskLogItem[];
  daily: TaskLogItem[];
}

export function PrintableDayReport({ date, dean, daily }: PrintableDayReportProps) {
  const deanDone = dean.filter((t) => t.status === 'done').length;
  const dailyDone = daily.filter((t) => t.status === 'done').length;
  const totalAll = dean.length + daily.length;
  const totalDone = deanDone + dailyDone;
  const overallPct = totalAll > 0 ? Math.round((totalDone / totalAll) * 100) : 0;

  return (
    <div className="print-only" dir="rtl" lang="ar">
      {/* Header */}
      <div
        style={{
          borderBottom: '2px solid #2563EB',
          paddingBottom: '12px',
          marginBottom: '18px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
        }}
      >
        <div>
          <h1
            style={{
              fontFamily: 'IBM Plex Sans Arabic, sans-serif',
              fontSize: '20pt',
              fontWeight: 700,
              color: '#1D4ED8',
              margin: 0,
            }}
          >
            أجندة اليوم — التقرير اليومي
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '12pt', color: '#475569' }}>
            {formatArabicFullDate(date)} ({date})
          </p>
        </div>
        <div style={{ textAlign: 'end', fontSize: '10.5pt', color: '#0F172A' }}>
          <div style={{ fontWeight: 700 }}>
            نسبة الإنجاز الكلية: {toArabicNumber(overallPct)}٪
          </div>
          <div style={{ color: '#64748B', marginTop: '2px' }}>
            {toArabicNumber(totalDone)} من {toArabicNumber(totalAll)} مهمة مكتملة
          </div>
        </div>
      </div>

      {/* Section 1: Dean Reception */}
      <ReportSectionTable
        title={`استقبال العميد (${toArabicNumber(deanDone)} / ${toArabicNumber(dean.length)})`}
        items={dean}
      />

      {/* Section 2: Daily Tasks */}
      <ReportSectionTable
        title={`المهام اليومية (${toArabicNumber(dailyDone)} / ${toArabicNumber(daily.length)})`}
        items={daily}
      />

      <div
        style={{
          marginTop: '20px',
          paddingTop: '10px',
          borderTop: '1px solid #CBD5E1',
          fontSize: '9.5pt',
          color: '#64748B',
          display: 'flex',
          justifyContent: 'space-between',
        }}
      >
        <span>توقيت القاهرة (Africa/Cairo)</span>
        <span>فريق العمل: مازن، عبدالرحمن، عمرو، لبيب</span>
      </div>
    </div>
  );
}

function ReportSectionTable({ title, items }: { title: string; items: TaskLogItem[] }) {
  const { locale, getLabel } = useStatusLabels();

  return (
    <div style={{ marginBottom: '20px' }}>
      <h2
        style={{
          fontFamily: 'IBM Plex Sans Arabic, sans-serif',
          fontSize: '13pt',
          fontWeight: 700,
          color: '#0F172A',
          margin: '0 0 8px 0',
        }}
      >
        {title}
      </h2>

      {items.length === 0 ? (
        <p style={{ fontSize: '10.5pt', color: '#64748B', margin: '6px 0' }}>
          لا توجد مهام مسجلة في هذا القسم لهذا اليوم.
        </p>
      ) : (
        <table className="print-table">
          <thead>
            <tr>
              <th style={{ width: '44%' }}>المهمة</th>
              <th style={{ width: '15%' }}>المسؤول</th>
              <th style={{ width: '12%' }}>الحالة</th>
              <th style={{ width: '14%' }}>نفّذها</th>
              <th style={{ width: '15%' }}>وقت الإنجاز</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.task_id}>
                <td>{item.title_snapshot}</td>
                <td>{getMemberName(item.owner_id)}</td>
                <td style={{ fontWeight: 700 }}>
                  <bdi dir={locale === 'en' ? 'ltr' : 'rtl'}>{getLabel(item.status)}</bdi>
                </td>
                <td>{item.done_by ? getMemberName(item.done_by) : '—'}</td>
                <td>{item.done_at ? formatCairoTime(item.done_at) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
