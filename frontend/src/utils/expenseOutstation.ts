export type OutstationDuration = {
  durationHours: number;
  durationDays: number;
};

/** ₹ per 24 calculated hours for OutStation / Travel Allowance. */
export const OUTSTATION_TRAVEL_ALLOWANCE_PER_DAY = 250;

/** @deprecated Use OUTSTATION_TRAVEL_ALLOWANCE_PER_DAY; kept for import compatibility. */
export const OUTSTATION_TRAVEL_ALLOWANCE_RATE_PER_HOUR =
  OUTSTATION_TRAVEL_ALLOWANCE_PER_DAY / 24;

function buildDateTime(dateValue: string, timeValue: string): Date | null {
  const date = String(dateValue || '').trim();
  const time = String(timeValue || '').trim();
  if (!date || !time) return null;
  const dt = new Date(`${date}T${time}`);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

export function computeOutstationDuration(
  arrivalDate: string,
  arrivalTime: string,
  departureDate: string,
  departureTime: string,
): OutstationDuration | null {
  const start = buildDateTime(arrivalDate, arrivalTime);
  const end = buildDateTime(departureDate, departureTime);
  if (!start || !end) return null;
  const diffMs = end.getTime() - start.getTime();
  if (diffMs < 0) return null;
  const durationHours = diffMs / (1000 * 60 * 60);
  const durationDays = durationHours / 24;
  return {
    durationHours: Math.round(durationHours * 100) / 100,
    durationDays: Math.round(durationDays * 100) / 100,
  };
}

/** Travel Allowance = (Total Calculated Hours ÷ 24) × 250 */
export function computeOutstationTravelAllowanceAmount(
  durationHours: number | null | undefined,
): number | null {
  const hours = Number(durationHours);
  if (!Number.isFinite(hours) || hours < 0) return null;
  return Math.round((hours / 24) * OUTSTATION_TRAVEL_ALLOWANCE_PER_DAY * 100) / 100;
}
