/**
 * Shared expense conditional rules (keep in sync with frontend).
 * Authoritative Travel → Car/Bike amount is computed in the expense service using
 * `expenseTravelAmount.js` and stored global rates.
 */

import { resolveTransportSubCategoryAlias } from '../constants/expenseSubCategories.js';

function isTransportLikeHead(expenseHead) {
  const head = String(expenseHead || '').trim();
  return head === 'Travel' || head === 'Transport';
}

export function isTravelCarOrBike(expenseHead, subCategory) {
  const sub = String(subCategory || '').trim();
  return isTransportLikeHead(expenseHead) && (sub === 'Car' || sub === 'Bike');
}

function normalizeTicketSub(subCategory) {
  return resolveTransportSubCategoryAlias(String(subCategory || '').trim());
}

/**
 * Ticket modes sharing From/To form (PNR is separate — see isTravelTicketWithPnr).
 * Legacy Travel + Transport Bus/Train naming eras are supported.
 */
export function isTravelTicketTransport(expenseHead, subCategory) {
  const head = String(expenseHead || '').trim();
  const sub = normalizeTicketSub(subCategory);
  if (!isTransportLikeHead(head)) return false;
  return sub === 'Flight' || sub === 'Bus' || sub === 'Taxi' || sub === 'Train';
}

/**
 * PNR required only for Flight and Train (not Taxi / Auto / Bus).
 */
export function isTravelTicketWithPnr(expenseHead, subCategory) {
  const head = String(expenseHead || '').trim();
  const sub = normalizeTicketSub(subCategory);
  if (!isTransportLikeHead(head)) return false;
  return sub === 'Flight' || sub === 'Train';
}

export function isHotelBookingSelf(expenseHead, subCategory) {
  const head = String(expenseHead || '').trim();
  const sub = String(subCategory || '').trim();
  return (
    (head === 'Hotel_Booking' && sub === 'Self') ||
    (head === 'Hotel Booking' && sub === 'Self Booking')
  );
}

export function assertTravelTicketTransportFields(data) {
  const from = String(data.fromLocation ?? '').trim();
  const to = String(data.toLocation ?? '').trim();
  if (!from) throw new Error('From is required for ticket transport expenses');
  if (!to) throw new Error('To is required for ticket transport expenses');
  if (isTravelTicketWithPnr(data.expenseHead, data.subCategory)) {
    const pnr = String(data.pnrNo ?? '').trim();
    if (!pnr) throw new Error('PNR No. is required for Flight/Train ticket expenses');
  }
}

export function isTravelOutstationAllowance(data) {
  const head = String(data?.expenseHead || '').trim();
  const outStation = String(data?.outStation || '').trim();
  return head === 'Travel' && outStation === 'Yes';
}

function parseDateTime(dateValue, timeValue) {
  const date = String(dateValue ?? '').trim();
  const time = String(timeValue ?? '').trim();
  if (!date || !time) return null;
  const dt = new Date(`${date}T${time}`);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

export function computeOutstationDuration(data) {
  const start = parseDateTime(data?.arrivalDate, data?.arrivalTime);
  const end = parseDateTime(data?.departureDate, data?.departureTime);
  if (!start || !end) return null;
  const diffMs = end.getTime() - start.getTime();
  if (diffMs < 0) return null;
  const durationHours = Math.round((diffMs / (1000 * 60 * 60)) * 100) / 100;
  const durationDays = Math.round((durationHours / 24) * 100) / 100;
  return { durationHours, durationDays };
}

/** ₹ per 24 calculated hours for OutStation / Travel Allowance. */
export const OUTSTATION_TRAVEL_ALLOWANCE_PER_DAY = 250;

/** @deprecated Prefer OUTSTATION_TRAVEL_ALLOWANCE_PER_DAY; kept for import compatibility. */
export const OUTSTATION_TRAVEL_ALLOWANCE_RATE_PER_HOUR =
  OUTSTATION_TRAVEL_ALLOWANCE_PER_DAY / 24;

/** Travel Allowance = (Total Calculated Hours ÷ 24) × 250 */
export function computeOutstationTravelAllowanceAmount(durationHours) {
  const hours = Number(durationHours);
  if (!Number.isFinite(hours) || hours < 0) return null;
  return Math.round((hours / 24) * OUTSTATION_TRAVEL_ALLOWANCE_PER_DAY * 100) / 100;
}

export function assertTravelCarBikeFields(data) {
  const from = String(data.fromLocation ?? '').trim();
  const to = String(data.toLocation ?? '').trim();
  const ret = String(data.returnType ?? '').trim();
  const kmRaw = data.kilometers;
  if (!from) throw new Error('From is required for Travel Car/Bike');
  if (!to) throw new Error('To is required for Travel Car/Bike');
  if (!ret) throw new Error('Return is required for Travel Car/Bike');
  if (kmRaw === undefined || kmRaw === null || String(kmRaw).trim() === '') {
    throw new Error('Kilometers is required for Travel Car/Bike');
  }
  const km = Number(kmRaw);
  if (Number.isNaN(km) || km < 0) {
    throw new Error('Kilometers must be a non-negative number');
  }
}

const FUEL_TYPES = new Set(['Petrol/Diesel', 'Electric']);

export function assertFuelTypeForTravelCarBike(data) {
  const ft = String(data.fuelType ?? '').trim();
  if (!ft) {
    throw new Error('Fuel Type is required for Travel Car/Bike');
  }
  if (!FUEL_TYPES.has(ft)) {
    throw new Error('Fuel Type must be Petrol/Diesel or Electric');
  }
}

export function assertHotelSelfStayDates(data) {
  const from = String(data.stayDateFrom ?? '').trim();
  const to = String(data.stayDateTo ?? '').trim();
  if (!from) throw new Error('Stay Date (From) is required for Hotel Booking Self');
  if (!to) throw new Error('Stay Date (To) is required for Hotel Booking Self');
  if (new Date(to) < new Date(from)) {
    throw new Error('Stay Date (To) cannot be earlier than Stay Date (From)');
  }
}

/**
 * Enforce conditional fields and amount rules on a fully merged expense row.
 * Amount may be negative (refunds). Zero remains invalid for manual amounts.
 */
export function validateExpenseBusinessRules(merged) {
  const head = merged?.expenseHead;
  const sub = merged?.subCategory != null ? String(merged.subCategory).trim() : '';
  const amountNum = Number(merged?.amount);

  if (isTravelOutstationAllowance(merged)) {
    const duration = computeOutstationDuration(merged);
    if (!duration) {
      throw new Error('Departure datetime cannot be earlier than arrival datetime');
    }
    return;
  }

  if (isTravelCarOrBike(head, sub)) {
    assertTravelCarBikeFields(merged);
    assertFuelTypeForTravelCarBike(merged);
    if (Number.isNaN(amountNum) || amountNum < 0) {
      throw new Error('amount must be a non-negative number for Travel Car/Bike');
    }
    return;
  }

  if (isTravelTicketTransport(head, sub)) {
    assertTravelTicketTransportFields(merged);
  }

  if (isHotelBookingSelf(head, sub)) {
    assertHotelSelfStayDates(merged);
  }

  if (!Number.isFinite(amountNum) || amountNum === 0) {
    throw new Error('amount must be a non-zero number (negative values allowed for refunds)');
  }
}
