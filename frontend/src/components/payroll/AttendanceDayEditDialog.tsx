import { useLayoutEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import type { PayrollAttendanceDay } from '../../types/payroll';
import TwentyFourHourTimeInput from './TwentyFourHourTimeInput';
import { liveAttendanceWorkDurationLabel } from '../../utils/attendanceDuration';
import { deriveAttendanceStatus } from '../../utils/attendanceCalendarRules';

type Props = {
  open: boolean;
  day: PayrollAttendanceDay | null;
  dateIso: string;
  location?: string | null;
  readOnly?: boolean;
  saving?: boolean;
  onClose: () => void;
  onSave: (times: { inTime: string; outTime: string }) => void;
};

export default function AttendanceDayEditDialog({
  open,
  day,
  dateIso,
  location = null,
  readOnly = false,
  saving = false,
  onClose,
  onSave,
}: Props) {
  const [inTime, setInTime] = useState('');
  const [outTime, setOutTime] = useState('');
  /** Remount time pickers after layout sync so Dialog autofocus cannot clear In Time. */
  const [pickerEpoch, setPickerEpoch] = useState(0);

  useLayoutEffect(() => {
    if (!open) return;
    setInTime(day?.inTime || '');
    setOutTime(day?.outTime || '');
    setPickerEpoch((n) => n + 1);
  }, [open, day?.attendanceId, day?.inTime, day?.outTime]);

  const liveWorking = useMemo(
    () => liveAttendanceWorkDurationLabel(inTime, outTime),
    [inTime, outTime],
  );

  const liveStatus = useMemo(() => {
    if (!day) return null;
    const preview: PayrollAttendanceDay = {
      ...day,
      inTime: inTime || null,
      outTime: outTime || null,
      workMinutes: undefined,
      workDurationLabel: liveWorking === '—' ? '' : liveWorking,
      hasMissingPunch: !(inTime && outTime),
    };
    return deriveAttendanceStatus(preview, dateIso, location);
  }, [day, inTime, outTime, liveWorking, dateIso, location]);

  const canSave = Boolean(day) && !readOnly && !saving;

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={(event) => {
          // Prevent Radix from focusing In Time before layout sync applies saved values.
          event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Edit attendance — {dateIso}</DialogTitle>
          <DialogDescription>
            {day
              ? `${day.employeeName} (${day.employeeCode}). Correct In/Out times using 24-hour HH:MM.`
              : 'No attendance record for this date.'}
          </DialogDescription>
        </DialogHeader>

        {day ? (
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-4">
              <TwentyFourHourTimeInput
                key={`in-${day.attendanceId}-${pickerEpoch}`}
                id="att-edit-in"
                label="In Time"
                value={inTime}
                onChange={setInTime}
                disabled={readOnly}
              />
              <TwentyFourHourTimeInput
                key={`out-${day.attendanceId}-${pickerEpoch}`}
                id="att-edit-out"
                label="Out Time"
                value={outTime}
                onChange={setOutTime}
                disabled={readOnly}
              />
            </div>
            <div className="text-sm text-muted-foreground space-y-1">
              <div>
                Working:{' '}
                <span className="text-[#212529] font-medium tabular-nums">{liveWorking}</span>
              </div>
              <div>
                Status:{' '}
                <span className="text-[#212529] font-medium">{liveStatus || '—'}</span>
              </div>
              {!(inTime && outTime) ? (
                <div className="text-orange-700 text-xs font-medium">Missing punch</div>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              Working duration updates as you edit. Minimum working-hour thresholds do not block
              saving in Step 3.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground py-4">
            This date has no imported attendance row for the selected employee.
          </p>
        )}

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {day && !readOnly ? (
            <Button
              type="button"
              className="bg-[#007BFF] hover:bg-[#0056b3]"
              disabled={!canSave}
              onClick={() => onSave({ inTime, outTime })}
            >
              {saving ? 'Saving…' : 'Save'}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
