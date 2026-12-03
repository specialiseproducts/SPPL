/** Historical Transport labels kept readable after Bus Ticket→Bus / Train Ticket→Train. */
export const TRANSPORT_SUBCATEGORY_ALIASES: Readonly<Record<string, string>> = {
  'Bus Ticket': 'Bus',
  'Train Ticket': 'Train',
};

/** Historical Office Expense label: EMD → EMD/ Tender Fee (selectable list uses the new label only). */
export const OFFICE_EXPENSE_SUBCATEGORY_ALIASES: Readonly<Record<string, string>> = {
  EMD: 'EMD/ Tender Fee',
};

export function resolveTransportSubCategoryAlias(subCategory: string): string {
  const sub = String(subCategory ?? '').trim();
  return TRANSPORT_SUBCATEGORY_ALIASES[sub] || sub;
}

export function resolveOfficeExpenseSubCategoryAlias(subCategory: string): string {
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
} as const;

export type ExpenseHeadKey = keyof typeof EXPENSE_SUBCATEGORY_MAP;

/** Alphabetically sorted canonical heads for create/edit dropdowns. */
export const EXPENSE_HEADS: ExpenseHeadKey[] = (
  Object.keys(EXPENSE_SUBCATEGORY_MAP) as ExpenseHeadKey[]
).sort((a, b) => a.localeCompare(b));

export function getSubcategoriesForHead(head: string): readonly string[] {
  const list = EXPENSE_SUBCATEGORY_MAP[head as ExpenseHeadKey];
  return list ?? [];
}

export function isCanonicalExpenseHead(head: string): head is ExpenseHeadKey {
  return Object.prototype.hasOwnProperty.call(EXPENSE_SUBCATEGORY_MAP, head);
}

export function isValidSubCategoryForHead(head: string, subCategory: string): boolean {
  if (!isCanonicalExpenseHead(head)) return true;
  const opts = getSubcategoriesForHead(head);
  const value = String(subCategory ?? '').trim();
  if (opts.includes(value)) return true;
  if (opts.includes(resolveTransportSubCategoryAlias(value))) return true;
  return opts.includes(resolveOfficeExpenseSubCategoryAlias(value));
}

/** Exact Expense Head → Subcategory pairs that show Company GSTIN (Yes/No). */
const COMPANY_GSTIN_SUBCATEGORIES: ReadonlyArray<readonly [string, string]> = [
  ['Transport', 'Agent: Ticket Booking'],
  ['Transport', 'Driver Charges'],
  ['Transport', 'Taxi'],
  ['Transport', 'Train'],
  ['Transport', 'Train Ticket'],
  ['Travel', 'Train'],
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
export function showCompanyGstInField(expenseHead: string, subCategory?: string): boolean {
  const head = String(expenseHead ?? '').trim();
  const sub = String(subCategory ?? '').trim();
  if (!head || !sub) return false;
  if (COMPANY_GSTIN_KEYS.has(`${head}\0${sub}`)) return true;
  const resolved = resolveTransportSubCategoryAlias(sub);
  return COMPANY_GSTIN_KEYS.has(`${head}\0${resolved}`);
}
