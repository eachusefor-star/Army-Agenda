import {
  formatArabicFullDate,
  formatCairoTime,
  toArabicNumber,
} from '../shared/cairoTime';
import { getMemberName, STATUS_META, type TaskLogItem } from '../shared/types';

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
          borderBottom: '2px solid #0F6B63',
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
              fontFamily: 'Cairo, sans-serif',
              fontSize: '20pt',
              fontWeight: 800,
              color: '#0F6B63',
              margin: 0,
            }}
          >
            أجندة اليوم — التقرير اليومي
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '12pt', color: '#4B5756' }}>
            {formatArabicFullDate(date)} ({date})
          </p>
        </div>
        <div style={{ textAlign: 'end', fontSize: '10.5pt', color: '#1B2A2F' }}>
          <div style={{ fontWeight: 700 }}>
            نسبة الإنجاز الكلية: {toArabicNumber(overallPct)}٪
          </div>
          <div style={{ color: '#6B7776', marginTop: '2px' }}>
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
          borderTop: '1px solid #D5CEC0',
          fontSize: '9.5pt',
          color: '#6B7776',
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
  return (
    <div style={{ marginBottom: '20px' }}>
      <h2
        style={{
          fontFamily: 'Cairo, sans-serif',
          fontSize: '13pt',
          fontWeight: 700,
          color: '#1B2A2F',
          margin: '0 0 8px 0',
        }}
      >
        {title}
      </h2>

      {items.length === 0 ? (
        <p style={{ fontSize: '10.5pt', color: '#6B7776', margin: '6px 0' }}>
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
                <td style={{ fontWeight: 700 }}>{STATUS_META[item.status].label}</td>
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
