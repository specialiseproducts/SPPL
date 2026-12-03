/**
 * Travel/Transport → Car/Bike amount: kilometers × configured per-km rate.
 * Keep aligned with `backend/src/utils/expenseTravelAmount.js`.
 *
 * Future: city/surge, caps, employee policies — extend here and the backend module together.
 */

import { resolveTransportSubCategoryAlias } from '../constants/expenseSubCategories';

function isTransportLikeHead(expenseHead: string): boolean {
  const head = String(expenseHead || '').trim();
  return head === 'Travel' || head === 'Transport';
}

export function isTravelCarOrBike(expenseHead: string, subCategory?: string): boolean {
  const sub = String(subCategory ?? '').trim();
  return isTransportLikeHead(expenseHead) && (sub === 'Car' || sub === 'Bike');
}

/**
 * Ticket modes sharing From/To form (PNR is separate — see isTravelTicketWithPnr).
 * Supports Bus/Train and historical Bus Ticket/Train Ticket labels.
 */
export function isTravelTicketTransport(expenseHead: string, subCategory?: string): boolean {
  const head = String(expenseHead || '').trim();
  const sub = resolveTransportSubCategoryAlias(String(subCategory ?? '').trim());
  if (head !== 'Travel' && head !== 'Transport') return false;
  return sub === 'Flight' || sub === 'Bus' || sub === 'Taxi' || sub === 'Train';
}

/** PNR required only for Flight and Train (not Taxi / Auto / Bus). */
export function isTravelTicketWithPnr(expenseHead: string, subCategory?: string): boolean {
  const head = String(expenseHead || '').trim();
  const sub = resolveTransportSubCategoryAlias(String(subCategory ?? '').trim());
  if (head !== 'Travel' && head !== 'Transport') return false;
  return sub === 'Flight' || sub === 'Train';
}

export function isHotelBookingSelf(expenseHead: string, subCategory?: string): boolean {
  const head = String(expenseHead || '').trim();
  const sub = String(subCategory ?? '').trim();
  return (
    (head === 'Hotel_Booking' && sub === 'Self') ||
    (head === 'Hotel Booking' && sub === 'Self Booking')
  );
}

/** Vehicle buckets from GET /api/expenses/settings/travel-rates */
export interface ExpenseTravelRateVehicle {
  petrolDieselRate?: number;
  electricRate?: number;
}

export interface ExpenseTravelRates {
  car: ExpenseTravelRateVehicle;
  bike: ExpenseTravelRateVehicle;
}

function safeNonNegativeNumber(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

export interface TravelCarBikeRupeeParams {
  expenseHead: string;
  subCategory?: string;
  kilometers?: number | string;
  fuelType?: string;
  rates: ExpenseTravelRates;
}

/**
 * @returns Rupees rounded to 2 decimal places; 0 if head/sub/fuel invalid.
 */
export function computeTravelCarBikeRupeeAmount({
  expenseHead,
  subCategory,
  kilometers,
  fuelType,
  rates,
}: TravelCarBikeRupeeParams): number {
  const head = String(expenseHead || '').trim();
  const sub = String(subCategory || '').trim();
  if (!isTransportLikeHead(head) || (sub !== 'Car' && sub !== 'Bike')) {
    return 0;
  }

  const km = safeNonNegativeNumber(kilometers);
  const ft = String(fuelType || '').trim();
  if (ft !== 'Petrol/Diesel' && ft !== 'Electric') {
    return 0;
  }

  const vehicleKey = sub === 'Car' ? 'car' : 'bike';
  const rateField = ft === 'Electric' ? 'electricRate' : 'petrolDieselRate';
  const bucket = rates?.[vehicleKey] ?? {};
  const rate = safeNonNegativeNumber(bucket[rateField as keyof ExpenseTravelRateVehicle]);

  const raw = km * rate;
  return Math.round(raw * 100) / 100;
}

/** Stable string for controlled amount input (avoids unnecessary "90.00" when integer). */
export function formatTravelCarBikeAmountField(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  if (!Number.isFinite(rounded)) return '0';
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}
