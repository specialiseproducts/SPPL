import { Card } from '../ui/card';
import type { AttendanceMonthSummary } from '../../utils/attendanceMonthSummary';

type Props = {
  summary: AttendanceMonthSummary | null;
  loading?: boolean;
  /** When attendance is not finalized for the month. */
  emptyHint?: string;
};

/**
 * Four monthly attendance summary cards for My Calendar / Team Calendar.
 * Visual language aligned with Daily Planner Team Performance summary cards.
 */
export default function AttendanceMonthSummaryCards({
  summary,
  loading = false,
  emptyHint = 'Finalized monthly attendance is not available for this month yet.',
}: Props) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i} className="border-gray-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Loading…</p>
            <p className="mt-2 text-2xl font-semibold text-[#212529]">—</p>
          </Card>
        ))}
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="rounded-md border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
        {emptyHint}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Card className="border-gray-200 bg-white p-4 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
          Monthly Attendance
        </p>
        <dl className="mt-3 space-y-1.5 text-sm text-[#212529]">
          <Row label="Total Working Days" value={summary.totalWorkingDays} />
          <Row label="Total Present Days" value={summary.totalPresentDays} />
          <div className="pt-1">
            <p className="text-xs font-medium text-gray-500">Total Absent/Leave Days</p>
            <div className="mt-1 space-y-1 pl-1">
              <Row label="Full Days" value={summary.absentFullDays} />
              <Row label="Half Days" value={summary.absentHalfDays} />
            </div>
          </div>
        </dl>
      </Card>

      <Card className="border-gray-200 bg-white p-4 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Leave Summary</p>
        <dl className="mt-3 space-y-2 text-sm text-[#212529]">
          <div>
            <p className="text-xs font-medium text-gray-500">Approved Leaves</p>
            <div className="mt-1 space-y-1 pl-1">
              <Row label="Full Days" value={summary.approvedLeaveFullDays} />
              <Row label="Half Days" value={summary.approvedLeaveHalfDays} />
            </div>
          </div>
          <div>
            <p className="text-xs font-medium text-gray-500">Unapproved Leaves</p>
            <div className="mt-1 space-y-1 pl-1">
              <Row label="Full Days" value={summary.unapprovedLeaveFullDays} />
              <Row label="Half Days" value={summary.unapprovedLeaveHalfDays} />
            </div>
          </div>
        </dl>
      </Card>

      <Card className="border-gray-200 bg-white p-4 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
          Attendance Exceptions
        </p>
        <dl className="mt-3 space-y-1.5 text-sm text-[#212529]">
          <Row label="Late In-Time Days" value={summary.lateInTimeDays} />
          <Row label="Less Working Hours Days" value={summary.lessWorkingHoursDays} />
        </dl>
      </Card>

      <Card className="border-gray-200 bg-white p-4 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Extra Working</p>
        <p className="mt-2 text-2xl font-semibold text-[#212529]">
          {summary.totalExtraWorkingDays}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">Total Extra Working Days</p>
      </Card>
    </div>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums text-[#212529]">{value}</dd>
    </div>
  );
}
