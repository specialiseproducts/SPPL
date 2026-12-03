/**
 * Expense head → sub category options (must stay in sync with frontend).
 * Historical heads (Travel, Hotel_Booking, Foreign_Travel, Misc., etc.) remain
 * displayable; validation is skipped for non-canonical heads.
 */

/** Historical Transport labels kept readable after Bus Ticket→Bus / Train Ticket→Train. */
export const TRANSPORT_SUBCATEGORY_ALIASES = Object.freeze({
  'Bus Ticket': 'Bus',
  'Train Ticket': 'Train',
});

/** Historical Office Expense label: EMD → EMD/ Tender Fee. */
export const OFFICE_EXPENSE_SUBCATEGORY_ALIASES = Object.freeze({
  EMD: 'EMD/ Tender Fee',
});

export function resolveTransportSubCategoryAlias(subCategory) {
  const sub = String(subCategory ?? '').trim();
  return TRANSPORT_SUBCATEGORY_ALIASES[sub] || sub;
}

export function resolveOfficeExpenseSubCategoryAlias(subCategory) {
  const sub = String(subCategory ?? '').trim();
  return OFFICE_EXPENSE_SUBCATEGORY_ALIASES[sub] || sub;
}

export const EXPENSE_SUBCATEGORY_MAP = {
  'AI Subscription': [
    'AWS Console',
    'ChatGPT',
    'Claude AI',
    'Cursor',
    'ET',
    'Fireflies.ai',
    'Railway',
  ],
  Communication: [
    'Internet',
    'Microsoft Exchange',
    'Microsoft Office 365',
    'Mobile Recharge: Annual',
    'Mobile Recharge: Monthly',
  ],
  Food: [
    'Breakfast',
    'Cake',
    'Chocolate',
    'Dinner',
    'Fruits',
    'Ice-cream',
    'Lunch',
    'Snacks',
    'Sweets',
    'Tea/Coffee',
    'Water',
  ],
  Fuel: ['CNG', 'Diesel', 'EV', 'Petrol'],
  'Hotel Booking': ['By Office', 'Self Booking'],
  'International Travel': [
    'Advance from Office in FE',
    'Return to Office',
    'Travel Insurance',
    'Visa Fee',
  ],
  'Office Expense': [
    'Air Conditioner',
    'Air Freshener',
    'Annual Gift',
    'Annual Pooja : Pandit',
    'Annual Pooja: Flowers',
    'Annual Pooja: Fruits',
    'Annual Pooja: Pooja Samagri',
    'Annual Pooja: Sweets',
    'Biscuits',
    'Books',
    'Bouquet: Birthday / Visitors',
    'Cloths: Dusting',
    'Courier',
    'CCTV Camera',
    'Delegate Fee',
    'EMD/ Tender Fee',
    'Exhibition Fee',
    'Gift Item for Exhibitions',
    'Headphone',
    'Labour Charges',
    'Laptop',
    'Laptop Bag',
    'Laptop Charger',
    'Notary',
    'Office Cleaning',
    'Paper Napkin/Tissue Paper',
    'Paper Plate & Cup',
    'Party: Factory',
    'Party: Office',
    'Photocopy',
    'Photography',
    'Power Cable',
    'Printer',
    'Printing: Catalogues',
    'Printing: Identity Cards',
    'Printing: Posters',
    'Printing: Visiting Cards',
    'Privacy Screen',
    'Speed Post',
    'Stamp Paper',
    'Stationary – Fragile Stickers',
    'Stationary: Box File',
    'Stationary: Cutter / Scissor',
    'Stationary: Diary',
    'Stationary: Envelope',
    'Stationary: Folder',
    'Stationary: Paper',
    'Stationary: Pen',
    'Stationary: Plastic Wrap',
    'Stationary: Printer Ink',
    'Stationary: Spiral Binding',
    'Stationary: Stapler',
    'Stationary: Stapler Pin',
    'Stationary: Tapes',
    'Tea: Factory',
    'Tea: Office',
    'Toiletry Items: Factory',
    'Toiletry Items: Office',
    'Tools',
    'Water',
  ],
  'Office Renovation': [
    'Carpenter',
    'Civil',
    'Electrical',
    'Hardware',
    'Painter',
    'Plumber',
    'POP',
  ],
  Transport: [
    'Agent: Ticket Booking',
    'Auto',
    'Bike',
    'Bus',
    'Cancellation Charges',
    'Car',
    'Driver Charges',
    'Excess Baggage',
    'Flight',
    'Lounge / Waiting Room',
    'Metro Pass / Ticket',
    'Monthly Railway Pass',
    'Parking Charges',
    'Quarterly Railway Pass',
    'Taxi',
    'Toll Tax',
    'Train',
    'Tram',
  ],
};

export function isCanonicalExpenseHead(head) {
  return Object.prototype.hasOwnProperty.call(EXPENSE_SUBCATEGORY_MAP, head);
}

/**
 * Enforces subCategory for canonical heads; skips legacy expense heads
 * (e.g. Travel outstation allowance) and historical values.
 * Accepts Transport aliases Bus Ticket / Train Ticket for historical records.
 */
export function validateSubCategoryForHead(expenseHead, subCategory) {
  if (!isCanonicalExpenseHead(expenseHead)) {
    return;
  }
  const value = (subCategory ?? '').trim();
  if (!value) {
    throw new Error('Sub Category is required');
  }
  const allowed = EXPENSE_SUBCATEGORY_MAP[expenseHead];
  if (allowed.includes(value)) return;
  const resolvedTransport = resolveTransportSubCategoryAlias(value);
  if (allowed.includes(resolvedTransport)) return;
  const resolvedOffice = resolveOfficeExpenseSubCategoryAlias(value);
  if (allowed.includes(resolvedOffice)) return;
  throw new Error('Sub Category does not match Expense Head');
}

/** Exact Expense Head → Subcategory pairs that show Company GSTIN (Yes/No). */
const COMPANY_GSTIN_SUBCATEGORIES = [
  ['Transport', 'Agent: Ticket Booking'],
  ['Transport', 'Driver Charges'],
  ['Transport', 'Taxi'],
  ['Transport', 'Train'],
  ['Transport', 'Train Ticket'], // historical alias
  ['Travel', 'Train'], // legacy head
  ['Hotel Booking', 'By Office'],
  ['Hotel Booking', 'Self Booking'],
  ['Communication', 'Mobile Recharge: Monthly'],
  ['Communication', 'Mobile Recharge: Annual'],
  ['Communication', 'Microsoft Office 365'],
  ['Communication', 'Microsoft Exchange'],
  ['Food', 'Dinner'],
  ['Food', 'Lunch'],
  ['Food', 'Breakfast'],
  ['AI Subscription', 'Cursor'],
  ['AI Subscription', 'AWS Console'],
  ['AI Subscription', 'Railway'],
  ['AI Subscription', 'Claude AI'],
  ['AI Subscription', 'ChatGPT'],
  ['AI Subscription', 'Fireflies.ai'],
  ['AI Subscription', 'ET'],
];

const COMPANY_GSTIN_KEYS = new Set(
  COMPANY_GSTIN_SUBCATEGORIES.map(([head, sub]) => `${head}\0${sub}`),
);

/** Company GSTIN Yes/No — only the approved Head/Subcategory combinations. */
export function showCompanyGstInField(expenseHead, subCategory) {
  const head = String(expenseHead ?? '').trim();
  const sub = String(subCategory ?? '').trim();
  if (!head || !sub) return false;
  if (COMPANY_GSTIN_KEYS.has(`${head}\0${sub}`)) return true;
  const resolved = resolveTransportSubCategoryAlias(sub);
  return COMPANY_GSTIN_KEYS.has(`${head}\0${resolved}`);
}
