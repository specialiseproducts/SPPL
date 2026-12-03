import { useEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent } from 'react';
import { Label } from '../ui/label';
import { Input } from '../ui/input';
import { cn } from '../ui/utils';

/**
 * Payroll Attendance-only 24-hour time input (HH:MM).
 * Mirrors Daily Planner TwelveHourTimeInput interaction (local draft digits,
 * commit valid HH:mm) but does NOT show AM/PM and must not be used in Daily Planner.
 */

const FIELD_WIDTH_PX = 48;

const digitFieldStyle: CSSProperties = {
  boxSizing: 'border-box',
  width: FIELD_WIDTH_PX,
  minWidth: FIELD_WIDTH_PX,
  maxWidth: FIELD_WIDTH_PX,
  flexGrow: 0,
  flexShrink: 0,
  flexBasis: FIELD_WIDTH_PX,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseHhMm(hhmm: string): { hour: string; minute: string } {
  const raw = String(hhmm || '').trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!match) return { hour: '', minute: '' };
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return { hour: '', minute: '' };
  }
  return { hour: pad2(h), minute: pad2(m) };
}

function partsToHhMm(hour: string, minute: string): string {
  const hRaw = String(hour ?? '').trim();
  const mRaw = String(minute ?? '').trim();
  if (!hRaw || !mRaw) return '';
  const h = Number(hRaw);
  const m = Number(mRaw);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '';
  if (h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${pad2(h)}:${pad2(m)}`;
}

type Props = {
  id: string;
  label?: string;
  value: string; // HH:mm
  onChange: (hhmm: string) => void;
  required?: boolean;
  error?: boolean;
  className?: string;
  disabled?: boolean;
};

export default function TwentyFourHourTimeInput({
  id,
  label,
  value,
  onChange,
  required = false,
  error = false,
  className,
  disabled = false,
}: Props) {
  const parsed = useMemo(() => parseHhMm(value), [value]);
  const [hour, setHour] = useState(parsed.hour);
  const [minute, setMinute] = useState(parsed.minute);
  const [editing, setEditing] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const hourRef = useRef(hour);
  const minuteRef = useRef(minute);
  const valueRef = useRef(value);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  hourRef.current = hour;
  minuteRef.current = minute;
  valueRef.current = value;

  useEffect(() => {
    if (editing) return;
    setHour(parsed.hour);
    setMinute(parsed.minute);
  }, [parsed.hour, parsed.minute, editing]);

  useEffect(
    () => () => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    },
    [],
  );

  const commit = (nextHour: string, nextMinute: string) => {
    const bothEmpty = !String(nextHour).trim() && !String(nextMinute).trim();
    if (bothEmpty) {
      if (valueRef.current) onChange('');
      return;
    }
    const hhmm = partsToHhMm(nextHour, nextMinute);
    if (!hhmm) return;
    if (hhmm !== valueRef.current) onChange(hhmm);
  };

  const onBlurContainer = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && containerRef.current?.contains(next)) return;
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    blurTimerRef.current = setTimeout(() => {
      setEditing(false);
      commit(hourRef.current, minuteRef.current);
      const committed = parseHhMm(valueRef.current);
      setHour(committed.hour);
      setMinute(committed.minute);
    }, 0);
  };

  return (
    <div className={cn('space-y-1', className)}>
      {label ? (
        <Label htmlFor={`${id}-hour`}>
          {label}
          {required ? ' *' : ''}
        </Label>
      ) : null}
      <div
        ref={containerRef}
        className="flex items-center gap-1"
        onFocus={() => {
          if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
          setEditing(true);
        }}
        onBlur={onBlurContainer}
      >
        <Input
          id={`${id}-hour`}
          inputMode="numeric"
          maxLength={2}
          placeholder="HH"
          disabled={disabled}
          aria-label={label ? `${label} hour` : 'Hour'}
          className={cn('h-8 px-1 text-center tabular-nums', error && 'border-destructive')}
          style={digitFieldStyle}
          value={hour}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
            setHour(digits);
          }}
          onBlur={() => {
            const n = Number(hour);
            if (hour !== '' && Number.isFinite(n) && n >= 0 && n <= 23) {
              setHour(pad2(n));
            }
          }}
        />
        <span className="text-sm text-muted-foreground">:</span>
        <Input
          id={`${id}-minute`}
          inputMode="numeric"
          maxLength={2}
          placeholder="MM"
          disabled={disabled}
          aria-label={label ? `${label} minute` : 'Minute'}
          className={cn('h-8 px-1 text-center tabular-nums', error && 'border-destructive')}
          style={digitFieldStyle}
          value={minute}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
            setMinute(digits);
          }}
          onBlur={() => {
            const n = Number(minute);
            if (minute !== '' && Number.isFinite(n) && n >= 0 && n <= 59) {
              setMinute(pad2(n));
            }
          }}
        />
      </div>
    </div>
  );
}
