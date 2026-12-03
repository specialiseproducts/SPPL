import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Label } from './ui/label';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Upload } from 'lucide-react';
import { toast } from 'sonner';
import type { ExpenseRecord } from './ExpensesTab';
import {
  EXPENSE_HEADS,
  getSubcategoriesForHead,
  isCanonicalExpenseHead,
  isValidSubCategoryForHead,
  showCompanyGstInField,
} from '../constants/expenseSubCategories';
import {
  isTravelCarOrBike,
  isTravelTicketTransport,
  isTravelTicketWithPnr,
  isHotelBookingSelf,
  computeTravelCarBikeRupeeAmount,
  formatTravelCarBikeAmountField,
  type ExpenseTravelRates,
} from '../utils/expenseAmountCalculation';
import { parseTravelRatesApiData } from '../utils/expenseTravelRatesFromApi';
import { apiFetch } from '../services/api';
import { computeOutstationDuration, computeOutstationTravelAllowanceAmount } from '../utils/expenseOutstation';
import {
  buildOutstationScreenshotsPdf,
  isOutstationScreenshotFile,
} from '../utils/outstationProofPdf';
import { ExpenseSearchableCombobox } from './expenses/ExpenseSearchableCombobox';
import {
  useExpenseLocationMastersQuery,
  useExpenseServiceProviderMastersQuery,
} from '../hooks/expenses/useExpensesQueries';
import { resolveMasterDisplayValue } from '../utils/expenseMasterNormalize';
import { cn } from './ui/utils';
import '../styles/expenseCreateForm.css';

interface ExpenseFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onReview: (expense: ExpenseRecord) => void;
  isAdmin: boolean;
  currentEmployeeCode?: string;
  currentUserName: string;
}

type CreateStep = 'select' | 'currency' | 'form';
type ExpenseCreateKind = 'traveling' | 'domestic' | 'international';
type InternationalCurrency = 'USD' | 'GBP' | 'EUR';

const CREATE_KIND_OPTIONS: { value: ExpenseCreateKind; label: string }[] = [
  { value: 'traveling', label: 'Traveling Allowances' },
  { value: 'domestic', label: 'Domestic Expense' },
  { value: 'international', label: 'International Expense' },
];

const CURRENCY_OPTIONS: { value: InternationalCurrency; label: string }[] = [
  { value: 'USD', label: 'USD ($)' },
  { value: 'GBP', label: 'Pound Sterling (£)' },
  { value: 'EUR', label: 'Euro (€)' },
];

const SUB_CATEGORY_UNSET = '__unset__';
const FUEL_TYPE_UNSET = '__fuel_unset__';
const SUPPORTING_FILE_EXT = /\.(doc|docx|pdf|jpg|jpeg|png|xls|xlsx)$/i;
const AMOUNT_INPUT_PATTERN = /^-?\d*(\.\d{0,2})?$/;
const EXPENSE_FILE_INPUT_CLASS =
  'flex h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors file:mr-3 file:rounded file:border-0 file:bg-sky-100 file:px-3 file:py-1.5 file:text-base file:font-semibold file:text-sky-800 hover:file:bg-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300';
/** Create form layout classes — see styles/expenseCreateForm.css */
const CREATE_FORM_GRID = 'expense-create-form-grid';
const CREATE_FIELD_SHELL = 'expense-create-field';
const CREATE_FIELD_ROW = 'expense-create-field-row';
const CREATE_FIELD_LABEL = 'expense-create-field-label';
const CREATE_FIELD_CONTROL = 'expense-create-field-control';
const CREATE_FIELD_HINT = 'expense-create-field-hint';
const CREATE_FIELD_HINT_OK = 'expense-create-field-hint expense-create-field-hint-ok';

/** Keep required `*` glued to the last label word (never alone on the next line). */
function withRequiredMark(label: string, required = true): string {
  const base = String(label ?? '')
    .replace(/\s*\*$/u, '')
    .trimEnd();
  return required ? `${base}\u00A0*` : base;
}

const emptyForm: {
  expenseHead: string;
  subCategory: string;
  location: string;
  purpose: string;
  serviceProvider: string;
  billNumber: string;
  companyGstIn: '' | 'Yes' | 'No';
  date: string;
  amount: string;
  monthYear: string;
  pnrNo: string;
  fromLocation: string;
  toLocation: string;
  returnType: string;
  kilometers: string;
  stayDateFrom: string;
  stayDateTo: string;
  supportingDocument: 'Yes' | 'No';
  fuelType: string;
  outStation: 'Yes' | 'No';
  arrivalDate: string;
  arrivalTime: string;
  departureDate: string;
  departureTime: string;
} = {
  expenseHead: 'Transport',
  subCategory: SUB_CATEGORY_UNSET,
  location: '',
  purpose: '',
  serviceProvider: '',
  billNumber: '',
  companyGstIn: '' as '' | 'Yes' | 'No',
  date: '',
  amount: '',
  monthYear: '',
  pnrNo: '',
  fromLocation: '',
  toLocation: '',
  returnType: '',
  kilometers: '',
  stayDateFrom: '',
  stayDateTo: '',
  supportingDocument: 'Yes' as 'Yes' | 'No',
  fuelType: FUEL_TYPE_UNSET,
  outStation: 'No' as 'Yes' | 'No',
  arrivalDate: '',
  arrivalTime: '',
  departureDate: '',
  departureTime: '',
};

function amountFieldLabel(currency: InternationalCurrency | 'INR' | null): string {
  if (currency === 'USD') return withRequiredMark('Amount (USD $)');
  if (currency === 'GBP') return withRequiredMark('Amount (GBP £)');
  if (currency === 'EUR') return withRequiredMark('Amount (EUR €)');
  return withRequiredMark('Amount (Rs)');
}

function internationalCurrencyDescription(currency: InternationalCurrency): string {
  if (currency === 'USD') return 'USD ($)';
  if (currency === 'GBP') return 'Pound Sterling (£)';
  return 'Euro (€)';
}

function isValidAmountText(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '-' || trimmed === '.' || trimmed === '-.') return false;
  if (!/^-?\d+(\.\d{1,2})?$/.test(trimmed)) return false;
  const n = Number(trimmed);
  // Allow negative refunds; reject zero (unchanged business rule).
  return Number.isFinite(n) && n !== 0;
}

export default function ExpenseFormModal({
  isOpen,
  onClose,
  onReview,
  isAdmin: _privileged,
  currentUserName,
  currentEmployeeCode: _currentEmployeeCode,
}: ExpenseFormModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [arrivalScreenshot, setArrivalScreenshot] = useState<File | null>(null);
  const [departureScreenshot, setDepartureScreenshot] = useState<File | null>(null);
  const [travelRates, setTravelRates] = useState<ExpenseTravelRates | null>(null);
  const [formData, setFormData] = useState({ ...emptyForm });
  const [createStep, setCreateStep] = useState<CreateStep>('select');
  const [createKind, setCreateKind] = useState<ExpenseCreateKind | ''>('');
  const [internationalCurrency, setInternationalCurrency] = useState<InternationalCurrency | ''>(
    '',
  );
  const prevShowTravelRef = useRef<boolean | null>(null);

  const activeCurrency: InternationalCurrency | 'INR' | null =
    createKind === 'international' && internationalCurrency
      ? internationalCurrency
      : createKind === 'domestic' || createKind === 'traveling'
        ? 'INR'
        : null;

  const beginFormForKind = (kind: ExpenseCreateKind, currency?: InternationalCurrency) => {
    if (kind === 'traveling') {
      setFormData({
        ...emptyForm,
        expenseHead: 'Travel',
        outStation: 'Yes',
        supportingDocument: 'Yes',
        amount: '0',
      });
    } else {
      setFormData({
        ...emptyForm,
        expenseHead: 'Transport',
        outStation: 'No',
      });
    }
    setCreateKind(kind);
    setInternationalCurrency(currency ?? '');
    setSelectedFile(null);
    setArrivalScreenshot(null);
    setDepartureScreenshot(null);
    prevShowTravelRef.current = null;
    setCreateStep('form');
  };

  useEffect(() => {
    if (!isOpen) return;
    setFormData({ ...emptyForm });
    setSelectedFile(null);
    setArrivalScreenshot(null);
    setDepartureScreenshot(null);
    setCreateStep('select');
    setCreateKind('');
    setInternationalCurrency('');
    prevShowTravelRef.current = null;
  }, [isOpen]);

  useEffect(() => {
    if (formData.supportingDocument === 'No') {
      setSelectedFile(null);
    }
  }, [formData.supportingDocument]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      try {
        const res = (await apiFetch('/api/expenses/settings/travel-rates')) as {
          success?: boolean;
          data?: unknown;
        };
        if (cancelled) return;
        const parsed = parseTravelRatesApiData(res?.data);
        if (res?.success && parsed) {
          setTravelRates(parsed);
        }
      } catch {
        /* submit path validates when needed */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const effectiveSubCategory =
    formData.subCategory === SUB_CATEGORY_UNSET ? '' : formData.subCategory.trim();
  const showTravelDetail =
    isTravelCarOrBike(formData.expenseHead, effectiveSubCategory) && Boolean(effectiveSubCategory);
  const showTicketTransport =
    isTravelTicketTransport(formData.expenseHead, effectiveSubCategory) &&
    Boolean(effectiveSubCategory);
  const showTicketPnr =
    isTravelTicketWithPnr(formData.expenseHead, effectiveSubCategory) &&
    Boolean(effectiveSubCategory);
  const isOutstationTravel = formData.expenseHead === 'Travel' && formData.outStation === 'Yes';
  const showHotelStay = isHotelBookingSelf(formData.expenseHead, effectiveSubCategory);
  const isAutoAmount = showTravelDetail && !isOutstationTravel;

  const serviceProviderMastersQuery = useExpenseServiceProviderMastersQuery(isOpen);
  const locationMastersQuery = useExpenseLocationMastersQuery(isOpen);
  const serviceProviderOptions = serviceProviderMastersQuery.data ?? [];
  const locationOptions = locationMastersQuery.data ?? [];

  useEffect(() => {
    let src = '';
    if (isOutstationTravel) {
      src = (formData.arrivalDate || formData.departureDate || '').trim();
    } else if (showHotelStay) {
      src = (formData.stayDateFrom || formData.stayDateTo || '').trim();
    } else if (formData.date) {
      src = formData.date.trim();
    }
    if (!src) {
      setFormData((prev) => (prev.monthYear !== '' ? { ...prev, monthYear: '' } : prev));
      return;
    }
    const dateObj = new Date(src);
    if (Number.isNaN(dateObj.getTime())) return;
    const month = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
    const year = String(dateObj.getUTCFullYear());
    const nextMonthYear = `${month}-${year}`;
    setFormData((prev) => {
      if (prev.monthYear === nextMonthYear) return prev;
      return { ...prev, monthYear: nextMonthYear };
    });
  }, [
    isOutstationTravel,
    showHotelStay,
    formData.date,
    formData.stayDateFrom,
    formData.stayDateTo,
    formData.arrivalDate,
    formData.departureDate,
  ]);

  useEffect(() => {
    if (!isOutstationTravel) return;
    const duration = computeOutstationDuration(
      formData.arrivalDate,
      formData.arrivalTime,
      formData.departureDate,
      formData.departureTime,
    );
    const allowance = duration
      ? computeOutstationTravelAllowanceAmount(duration.durationHours)
      : null;
    const nextAmount = allowance != null ? String(allowance) : '';
    setFormData((prev) => (prev.amount === nextAmount ? prev : { ...prev, amount: nextAmount }));
  }, [
    isOutstationTravel,
    formData.arrivalDate,
    formData.arrivalTime,
    formData.departureDate,
    formData.departureTime,
  ]);

  useEffect(() => {
    if (!showHotelStay) return;
    setFormData((prev) => (prev.date ? { ...prev, date: '' } : prev));
  }, [showHotelStay]);

  useEffect(() => {
    const wasTravelDetail = prevShowTravelRef.current;
    prevShowTravelRef.current = showTravelDetail;
    if (!showTravelDetail) return;
    if (wasTravelDetail !== false) return;
    setFormData((prev) => ({
      ...prev,
      serviceProvider: '',
      billNumber: '',
      supportingDocument: 'No',
    }));
    setSelectedFile(null);
  }, [showTravelDetail]);

  useEffect(() => {
    if (!isOpen || !travelRates || !showTravelDetail) return;

    const rawKm = formData.kilometers.trim();
    const kmParsed = rawKm === '' ? 0 : parseFloat(rawKm);
    const kmSafe = Number.isFinite(kmParsed) ? kmParsed : 0;
    const fuel = formData.fuelType !== FUEL_TYPE_UNSET ? formData.fuelType.trim() : '';

    const computed = computeTravelCarBikeRupeeAmount({
      expenseHead: formData.expenseHead,
      subCategory: effectiveSubCategory,
      kilometers: kmSafe,
      fuelType: fuel,
      rates: travelRates,
    });
    const nextAmount = formatTravelCarBikeAmountField(computed);

    setFormData((prev) => {
      if (prev.amount === nextAmount) return prev;
      return { ...prev, amount: nextAmount };
    });
  }, [
    isOpen,
    travelRates,
    showTravelDetail,
    formData.expenseHead,
    formData.subCategory,
    formData.kilometers,
    formData.fuelType,
    effectiveSubCategory,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isOutstationTravel) {
      if (!formData.arrivalDate || !formData.arrivalTime || !formData.departureDate || !formData.departureTime) {
        toast.error('Arrival and departure date/time are required');
        return;
      }
      const duration = computeOutstationDuration(
        formData.arrivalDate,
        formData.arrivalTime,
        formData.departureDate,
        formData.departureTime,
      );
      if (!duration) {
        toast.error('Departure datetime cannot be earlier than arrival datetime');
        return;
      }
      if (!arrivalScreenshot) {
        toast.error('Please upload Arrival Screenshot');
        return;
      }
      if (!isOutstationScreenshotFile(arrivalScreenshot)) {
        toast.error('Invalid Arrival Screenshot. Allowed: JPG, JPEG, PNG');
        return;
      }
      if (!departureScreenshot) {
        toast.error('Please upload Departure Screenshot');
        return;
      }
      if (!isOutstationScreenshotFile(departureScreenshot)) {
        toast.error('Invalid Departure Screenshot. Allowed: JPG, JPEG, PNG');
        return;
      }
    }

    if (!isOutstationTravel && !formData.location.trim()) {
      toast.error('Please enter city');
      return;
    }
    if (!isOutstationTravel && !formData.purpose.trim()) {
      toast.error('Please enter purpose');
      return;
    }
    if (!isOutstationTravel && !showTravelDetail && !formData.serviceProvider.trim()) {
      toast.error('Please enter service provider name');
      return;
    }
    if (!isOutstationTravel && !showTravelDetail && !formData.billNumber.trim()) {
      toast.error('Please enter bill number or "NA"');
      return;
    }
    if (
      showCompanyGstInField(formData.expenseHead, effectiveSubCategory) &&
      formData.companyGstIn !== 'Yes' &&
      formData.companyGstIn !== 'No'
    ) {
      toast.error('Please select whether you gave Company GSTIN');
      return;
    }
    if (!isOutstationTravel && !showHotelStay && !formData.date) {
      toast.error('Please select a date');
      return;
    }

    if (isCanonicalExpenseHead(formData.expenseHead) && !isOutstationTravel) {
      const sub = formData.subCategory === SUB_CATEGORY_UNSET ? '' : formData.subCategory.trim();
      if (!sub) {
        toast.error('Please select a sub category');
        return;
      }
      if (!isValidSubCategoryForHead(formData.expenseHead, sub)) {
        toast.error('Sub category does not match expense head');
        return;
      }
    }

    if (showTicketTransport && !isOutstationTravel) {
      if (showTicketPnr && !formData.pnrNo.trim()) {
        toast.error('Please enter PNR No.');
        return;
      }
      if (!formData.fromLocation.trim()) {
        toast.error('Please enter From');
        return;
      }
      if (!formData.toLocation.trim()) {
        toast.error('Please enter To');
        return;
      }
    }

    if (showTravelDetail) {
      if (!formData.fromLocation.trim()) {
        toast.error('Please enter From');
        return;
      }
      if (!formData.toLocation.trim()) {
        toast.error('Please enter To');
        return;
      }
      if (!formData.returnType.trim()) {
        toast.error('Please enter Return');
        return;
      }
      if (!formData.kilometers.trim()) {
        toast.error('Please enter kilometers');
        return;
      }
      const km = parseFloat(formData.kilometers);
      if (Number.isNaN(km) || km < 0) {
        toast.error('Kilometers must be a valid non-negative number');
        return;
      }
      if (formData.fuelType === FUEL_TYPE_UNSET || !formData.fuelType.trim()) {
        toast.error('Please select fuel type');
        return;
      }
    }

    if (
      !isOutstationTravel &&
      !showTravelDetail &&
      formData.supportingDocument === 'Yes'
    ) {
      if (!selectedFile) {
        toast.error('Please attach a supporting document');
        return;
      }
      if (!SUPPORTING_FILE_EXT.test(selectedFile.name)) {
        toast.error('Invalid file type. Allowed: DOC, DOCX, PDF, JPG, JPEG, PNG, XLS, XLSX');
        return;
      }
    }

    if (!isOutstationTravel && showHotelStay) {
      if (!formData.stayDateFrom) {
        toast.error('Please select date (from)');
        return;
      }
      if (!formData.stayDateTo) {
        toast.error('Please select date (to)');
        return;
      }
      if (new Date(formData.stayDateTo) < new Date(formData.stayDateFrom)) {
        toast.error('Date (to) cannot be earlier than date (from)');
        return;
      }
    }

    let amountNum: number;
    if (isOutstationTravel) {
      const duration = computeOutstationDuration(
        formData.arrivalDate,
        formData.arrivalTime,
        formData.departureDate,
        formData.departureTime,
      );
      const allowance = duration
        ? computeOutstationTravelAllowanceAmount(duration.durationHours)
        : null;
      if (allowance == null) {
        toast.error('Unable to calculate Travel Allowance amount');
        return;
      }
      amountNum = allowance;
    } else if (isAutoAmount) {
      if (!travelRates) {
        toast.error('Travel rates could not be loaded. Please try again.');
        return;
      }
      const rawKm = formData.kilometers.trim();
      const kmParsed = rawKm === '' ? 0 : parseFloat(rawKm);
      const kmSafe = Number.isFinite(kmParsed) ? kmParsed : 0;
      const fuel = formData.fuelType !== FUEL_TYPE_UNSET ? formData.fuelType.trim() : '';
      amountNum = computeTravelCarBikeRupeeAmount({
        expenseHead: formData.expenseHead,
        subCategory: effectiveSubCategory,
        kilometers: kmSafe,
        fuelType: fuel,
        rates: travelRates,
      });
      if (!Number.isFinite(amountNum) || amountNum < 0) {
        toast.error('Invalid calculated amount');
        return;
      }
    } else {
      if (!isValidAmountText(formData.amount)) {
        toast.error('Please enter a valid amount');
        return;
      }
      amountNum = parseFloat(formData.amount);
    }

    const subCategoryResolved =
      formData.subCategory === SUB_CATEGORY_UNSET ? '' : formData.subCategory.trim();
    const submissionDate = isOutstationTravel
      ? formData.arrivalDate.trim()
      : showHotelStay
      ? (formData.stayDateFrom || formData.stayDateTo || '').trim()
      : formData.date.trim();

    let outstationProofFile: File | undefined;
    if (isOutstationTravel && arrivalScreenshot && departureScreenshot) {
      try {
        outstationProofFile = await buildOutstationScreenshotsPdf(
          arrivalScreenshot,
          departureScreenshot,
          'outstation-proof.pdf',
        );
      } catch {
        toast.error('Failed to generate proof PDF from screenshots');
        return;
      }
    }

    const wantsSupportingFile = isOutstationTravel
      ? Boolean(outstationProofFile)
      : !showTravelDetail && formData.supportingDocument === 'Yes';
    const proofOrSelected = isOutstationTravel ? outstationProofFile : selectedFile || undefined;
    const outstationDuration = isOutstationTravel
      ? computeOutstationDuration(
          formData.arrivalDate,
          formData.arrivalTime,
          formData.departureDate,
          formData.departureTime,
        )
      : null;

    const expense: ExpenseRecord = {
      expenseId: '',
      expenseHead: formData.expenseHead,
      subCategory: subCategoryResolved || undefined,
      location: isOutstationTravel
        ? ''
        : resolveMasterDisplayValue(formData.location, locationOptions),
      purpose: isOutstationTravel ? '' : formData.purpose.trim(),
      serviceProvider:
        showTravelDetail || isOutstationTravel
          ? ''
          : resolveMasterDisplayValue(formData.serviceProvider, serviceProviderOptions),
      billNumber: showTravelDetail || isOutstationTravel ? '' : formData.billNumber.trim(),
      ...(showCompanyGstInField(formData.expenseHead, effectiveSubCategory) &&
      (formData.companyGstIn === 'Yes' || formData.companyGstIn === 'No')
        ? { companyGstIn: formData.companyGstIn }
        : {}),
      date: submissionDate,
      amount: amountNum,
      ...(createKind === 'international' && internationalCurrency
        ? { currency: internationalCurrency }
        : createKind === 'domestic'
          ? { currency: 'INR' as const }
          : {}),
      employeeName: currentUserName,
      monthYear: formData.monthYear,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      supportingDocument: isOutstationTravel
        ? 'Yes'
        : showTravelDetail && !isOutstationTravel
          ? 'No'
          : formData.supportingDocument,
      selectedFile: wantsSupportingFile ? proofOrSelected : undefined,
      documents:
        wantsSupportingFile && proofOrSelected
          ? [{ fileName: proofOrSelected.name, fileUrl: `/uploads/expenses/${proofOrSelected.name}` }]
          : [],
      ...(showTicketTransport && !isOutstationTravel
        ? {
            ...(showTicketPnr ? { pnrNo: formData.pnrNo.trim() } : {}),
            fromLocation: formData.fromLocation.trim(),
            toLocation: formData.toLocation.trim(),
          }
        : {}),
      ...(showTravelDetail && !isOutstationTravel
        ? {
            fromLocation: formData.fromLocation.trim(),
            toLocation: formData.toLocation.trim(),
            returnType: formData.returnType.trim(),
            kilometers: parseFloat(formData.kilometers) || 0,
            fuelType: formData.fuelType !== FUEL_TYPE_UNSET ? formData.fuelType : undefined,
          }
        : {}),
      ...(showHotelStay && !isOutstationTravel
        ? { stayDateFrom: formData.stayDateFrom, stayDateTo: formData.stayDateTo }
        : {}),
      ...(isOutstationTravel
        ? {
            outStation: 'Yes' as const,
            arrivalDate: formData.arrivalDate,
            arrivalTime: formData.arrivalTime,
            departureDate: formData.departureDate,
            departureTime: formData.departureTime,
            durationHours: outstationDuration?.durationHours,
            durationDays: outstationDuration?.durationDays,
            travelAllowanceAmount: amountNum,
          }
        : {
            outStation: formData.expenseHead === 'Travel' ? ('No' as const) : undefined,
          }),
    };

    onReview(expense);
    onClose();
  };

  const subCategoryOptions = useMemo(
    () => getSubcategoriesForHead(formData.expenseHead),
    [formData.expenseHead],
  );
  const subCategoryDisabled =
    !formData.expenseHead || !isCanonicalExpenseHead(formData.expenseHead);

  if (createStep === 'select') {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Create New Record</DialogTitle>
            <DialogDescription>Select the type of expense to create</DialogDescription>
          </DialogHeader>
          <div className="space-y-2" role="radiogroup" aria-label="Expense type">
            {CREATE_KIND_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-md border border-gray-200 px-3 py-2 text-sm hover:bg-gray-50',
                  createKind === option.value && 'border-blue-300 bg-blue-50',
                )}
              >
                <input
                  type="radio"
                  name="expense-create-kind"
                  className="h-4 w-4 accent-[#007BFF]"
                  checked={createKind === option.value}
                  onChange={() => setCreateKind(option.value)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              className="bg-[#007BFF] hover:bg-[#0056b3]"
              disabled={!createKind}
              onClick={() => {
                if (createKind === 'international') {
                  setInternationalCurrency('');
                  setCreateStep('currency');
                  return;
                }
                if (createKind === 'traveling' || createKind === 'domestic') {
                  beginFormForKind(createKind);
                }
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (createStep === 'currency') {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Select Currency</DialogTitle>
            <DialogDescription>Choose the currency for this international expense</DialogDescription>
          </DialogHeader>
          <div className="space-y-2" role="radiogroup" aria-label="Currency">
            {CURRENCY_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-md border border-gray-200 px-3 py-2 text-sm hover:bg-gray-50',
                  internationalCurrency === option.value && 'border-blue-300 bg-blue-50',
                )}
              >
                <input
                  type="radio"
                  name="expense-currency"
                  className="h-4 w-4 accent-[#007BFF]"
                  checked={internationalCurrency === option.value}
                  onChange={() => setInternationalCurrency(option.value)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateStep('select')}>
              Back
            </Button>
            <Button
              type="button"
              className="bg-[#007BFF] hover:bg-[#0056b3]"
              disabled={!internationalCurrency}
              onClick={() => {
                if (!internationalCurrency) return;
                beginFormForKind('international', internationalCurrency);
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const travelingLocked = createKind === 'traveling';
  const showGstField = showCompanyGstInField(formData.expenseHead, effectiveSubCategory);

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent
        className={cn(
          // Override DialogContent default `grid` + fixed centering height stretch.
          '!flex !h-auto !max-h-[92vh] !w-[min(98vw,1600px)] !max-w-[1600px] !flex-col !gap-0 overflow-hidden !p-0 sm:!max-w-[1600px]',
        )}
        style={{
          width: 'min(98vw, 1600px)',
          maxWidth: '1600px',
          height: 'auto',
          maxHeight: '92vh',
        }}
      >
        <div className="flex w-full shrink-0 flex-col gap-1 border-b border-gray-200 px-6 py-3 pr-12">
          <DialogTitle className="text-left text-lg font-semibold leading-none">
            Create New Expense Record
          </DialogTitle>
          <DialogDescription className="text-left">
            {createKind === 'traveling'
              ? 'Traveling Allowances — OutStation travel form'
              : createKind === 'international' && internationalCurrency
                ? `International Expense — ${internationalCurrencyDescription(internationalCurrency)}`
                : 'Fill in the expense details below'}
          </DialogDescription>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex min-h-0 max-h-[calc(92vh-8.5rem)] flex-col overflow-hidden"
        >
          <div className="min-h-0 overflow-x-hidden overflow-y-auto px-6 py-4">
            <div className={CREATE_FORM_GRID}>
              {/* 1. Date */}
              {!isOutstationTravel && !showHotelStay ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="date" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('Date')}
                    </Label>
                    <Input
                      id="date"
                      type="date"
                      className={CREATE_FIELD_CONTROL}
                      value={formData.date}
                      onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    />
                  </div>
                </div>
              ) : null}

              {/* 2. Expense Head — hidden for Traveling Allowances (still auto-set to Travel) */}
              {!travelingLocked ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="expense_head" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('Expense Head')}
                    </Label>
                    <div className={CREATE_FIELD_CONTROL}>
                      <Select
                        value={formData.expenseHead}
                        onValueChange={(value) =>
                          setFormData({
                            ...formData,
                            expenseHead: value,
                            subCategory: SUB_CATEGORY_UNSET,
                            companyGstIn: '',
                            fromLocation: '',
                            toLocation: '',
                            returnType: '',
                            kilometers: '',
                            stayDateFrom: '',
                            stayDateTo: '',
                            fuelType: FUEL_TYPE_UNSET,
                            pnrNo: '',
                            outStation: 'No',
                            arrivalDate: '',
                            arrivalTime: '',
                            departureDate: '',
                            departureTime: '',
                            amount: isTravelCarOrBike(value, '') ? '0' : formData.amount,
                          })
                        }
                      >
                        <SelectTrigger id="expense_head" className="w-full min-w-0">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {EXPENSE_HEADS.map((head) => (
                            <SelectItem key={head} value={head}>
                              {head}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* 3. Sub Category */}
              {!isOutstationTravel ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="sub_category" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('Sub Category', !subCategoryDisabled)}
                    </Label>
                    <div className={CREATE_FIELD_CONTROL}>
                      <Select
                        value={formData.subCategory}
                        onValueChange={(value) => {
                          const wasTravelDetail = isTravelCarOrBike(
                            formData.expenseHead,
                            effectiveSubCategory,
                          );
                          const willTravelDetail = isTravelCarOrBike(formData.expenseHead, value);
                          const wasTicketTransport = isTravelTicketTransport(
                            formData.expenseHead,
                            effectiveSubCategory,
                          );
                          const willTicketTransport = isTravelTicketTransport(
                            formData.expenseHead,
                            value,
                          );
                          const willTicketPnr = isTravelTicketWithPnr(formData.expenseHead, value);
                          const wasHotelSelf = isHotelBookingSelf(
                            formData.expenseHead,
                            effectiveSubCategory,
                          );
                          const willHotelSelf = isHotelBookingSelf(formData.expenseHead, value);
                          setFormData({
                            ...formData,
                            subCategory: value,
                            companyGstIn: showCompanyGstInField(formData.expenseHead, value)
                              ? formData.companyGstIn
                              : '',
                            ...(wasTravelDetail && !willTravelDetail
                              ? {
                                  fromLocation: '',
                                  toLocation: '',
                                  returnType: '',
                                  kilometers: '',
                                  fuelType: FUEL_TYPE_UNSET,
                                  amount: formData.amount === '0' ? '' : formData.amount,
                                  serviceProvider: '',
                                  billNumber: '',
                                  supportingDocument: 'Yes' as const,
                                }
                              : {}),
                            ...(willTravelDetail && !wasTravelDetail
                              ? {
                                  amount: '0',
                                  fuelType: FUEL_TYPE_UNSET,
                                  serviceProvider: '',
                                  billNumber: '',
                                  supportingDocument: 'No' as const,
                                  pnrNo: '',
                                }
                              : {}),
                            ...(wasTicketTransport && !willTicketTransport
                              ? {
                                  pnrNo: '',
                                  fromLocation: '',
                                  toLocation: '',
                                }
                              : {}),
                            ...(willTicketTransport && !wasTicketTransport
                              ? {
                                  location: '',
                                  pnrNo: willTicketPnr ? formData.pnrNo : '',
                                  fromLocation: '',
                                  toLocation: '',
                                }
                              : {}),
                            ...(!willTicketPnr ? { pnrNo: '' } : {}),
                            ...(wasHotelSelf && !willHotelSelf
                              ? { stayDateFrom: '', stayDateTo: '' }
                              : {}),
                            ...(willHotelSelf && !wasHotelSelf ? { date: '' } : {}),
                          });
                        }}
                        disabled={subCategoryDisabled}
                      >
                        <SelectTrigger
                          id="sub_category"
                          className={cn('w-full min-w-0', subCategoryDisabled ? 'opacity-70' : '')}
                        >
                          <SelectValue placeholder="Select Sub Category" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem
                            value={SUB_CATEGORY_UNSET}
                            disabled
                            className="text-muted-foreground"
                          >
                            Select sub category
                          </SelectItem>
                          {subCategoryOptions.map((opt) => (
                            <SelectItem key={opt} value={opt}>
                              {opt}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* OutStation is auto-set to Yes for Traveling Allowances — hidden from create UI */}

              {isOutstationTravel ? (
                <>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="arrival_date" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Arrival Date')}
                      </Label>
                      <Input
                        id="arrival_date"
                        type="date"
                        className={CREATE_FIELD_CONTROL}
                        value={formData.arrivalDate}
                        onChange={(e) => setFormData({ ...formData, arrivalDate: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="arrival_time" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Arrival Time')}
                      </Label>
                      <Input
                        id="arrival_time"
                        type="time"
                        className={CREATE_FIELD_CONTROL}
                        value={formData.arrivalTime}
                        onChange={(e) => setFormData({ ...formData, arrivalTime: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="arrival_screenshot" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Upload Screenshot')}
                      </Label>
                      <div className={cn(CREATE_FIELD_CONTROL, 'flex items-center gap-2')}>
                        <input
                          id="arrival_screenshot"
                          type="file"
                          accept=".jpg,.jpeg,.png"
                          onChange={(e) => {
                            const f = e.target.files?.[0] ?? null;
                            if (f && !isOutstationScreenshotFile(f)) {
                              toast.error('Invalid file type. Allowed: JPG, JPEG, PNG');
                              e.target.value = '';
                              setArrivalScreenshot(null);
                              return;
                            }
                            setArrivalScreenshot(f);
                          }}
                          className={EXPENSE_FILE_INPUT_CLASS}
                        />
                        <Upload className="h-5 w-5 shrink-0 text-gray-400" />
                      </div>
                    </div>
                    <p className={CREATE_FIELD_HINT}>JPG, JPEG, PNG — arrival date &amp; time proof</p>
                    {arrivalScreenshot ? (
                      <p className={CREATE_FIELD_HINT_OK}>✓ {arrivalScreenshot.name}</p>
                    ) : null}
                  </div>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="departure_date" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Departure Date (last)')}
                      </Label>
                      <Input
                        id="departure_date"
                        type="date"
                        className={CREATE_FIELD_CONTROL}
                        value={formData.departureDate}
                        onChange={(e) => setFormData({ ...formData, departureDate: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="departure_time" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Departure Time')}
                      </Label>
                      <Input
                        id="departure_time"
                        type="time"
                        className={CREATE_FIELD_CONTROL}
                        value={formData.departureTime}
                        onChange={(e) => setFormData({ ...formData, departureTime: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="departure_screenshot" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Upload Screenshot')}
                      </Label>
                      <div className={cn(CREATE_FIELD_CONTROL, 'flex items-center gap-2')}>
                        <input
                          id="departure_screenshot"
                          type="file"
                          accept=".jpg,.jpeg,.png"
                          onChange={(e) => {
                            const f = e.target.files?.[0] ?? null;
                            if (f && !isOutstationScreenshotFile(f)) {
                              toast.error('Invalid file type. Allowed: JPG, JPEG, PNG');
                              e.target.value = '';
                              setDepartureScreenshot(null);
                              return;
                            }
                            setDepartureScreenshot(f);
                          }}
                          className={EXPENSE_FILE_INPUT_CLASS}
                        />
                        <Upload className="h-5 w-5 shrink-0 text-gray-400" />
                      </div>
                    </div>
                    <p className={CREATE_FIELD_HINT}>JPG, JPEG, PNG — departure date &amp; time proof</p>
                    {departureScreenshot ? (
                      <p className={CREATE_FIELD_HINT_OK}>✓ {departureScreenshot.name}</p>
                    ) : null}
                  </div>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="outstation_amount" className={CREATE_FIELD_LABEL}>
                        {amountFieldLabel('INR')}
                      </Label>
                      <Input
                        id="outstation_amount"
                        type="text"
                        inputMode="decimal"
                        placeholder="Auto calculated"
                        value={formData.amount}
                        disabled
                        readOnly
                        className={cn(CREATE_FIELD_CONTROL, 'bg-gray-50')}
                      />
                    </div>
                    <p className={CREATE_FIELD_HINT}>
                      Auto-calculated as (Total Hours ÷ 24) × ₹250.
                    </p>
                  </div>
                </>
              ) : null}

              {!isOutstationTravel ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="purpose" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('Purpose')}
                    </Label>
                    <Input
                      id="purpose"
                      className={CREATE_FIELD_CONTROL}
                      placeholder="Enter purpose of expense"
                      value={formData.purpose}
                      onChange={(e) => setFormData({ ...formData, purpose: e.target.value })}
                    />
                  </div>
                </div>
              ) : null}

              {!isOutstationTravel ? (
                <div className={CREATE_FIELD_SHELL}>
                  <ExpenseSearchableCombobox
                    id="location"
                    label={withRequiredMark('City')}
                    layout="inline"
                    placeholder="Enter city"
                    value={formData.location}
                    options={locationOptions}
                    onChange={(value) => setFormData({ ...formData, location: value })}
                  />
                </div>
              ) : null}

              {!isOutstationTravel && (showTicketTransport || showTravelDetail) ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="to_location" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('To')}
                    </Label>
                    <Input
                      id="to_location"
                      className={CREATE_FIELD_CONTROL}
                      placeholder={showTravelDetail ? 'Destination' : 'To'}
                      value={formData.toLocation}
                      onChange={(e) => setFormData({ ...formData, toLocation: e.target.value })}
                    />
                  </div>
                </div>
              ) : null}

              {!isOutstationTravel && (showTicketTransport || showTravelDetail) ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="from_location" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('From')}
                    </Label>
                    <Input
                      id="from_location"
                      className={CREATE_FIELD_CONTROL}
                      placeholder={showTravelDetail ? 'Start location' : 'From'}
                      value={formData.fromLocation}
                      onChange={(e) => setFormData({ ...formData, fromLocation: e.target.value })}
                    />
                  </div>
                </div>
              ) : null}

              {!isOutstationTravel && !showTravelDetail ? (
                <div className={CREATE_FIELD_SHELL}>
                  <ExpenseSearchableCombobox
                    id="service_provider"
                    label={withRequiredMark('Service Provider Name')}
                    layout="inline"
                    placeholder="Enter service provider"
                    value={formData.serviceProvider}
                    options={serviceProviderOptions}
                    onChange={(value) => setFormData({ ...formData, serviceProvider: value })}
                  />
                </div>
              ) : null}

              {!isOutstationTravel && !showTravelDetail ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="bill_number" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('Invoice Number')}
                    </Label>
                    <Input
                      id="bill_number"
                      className={CREATE_FIELD_CONTROL}
                      placeholder="Enter bill number or NA"
                      value={formData.billNumber}
                      onChange={(e) => setFormData({ ...formData, billNumber: e.target.value })}
                    />
                  </div>
                </div>
              ) : null}

              {!isOutstationTravel && !showTravelDetail && showGstField ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="company_gst_in" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark("Company's GSTIN added in the Invoice")}
                    </Label>
                    <div className={CREATE_FIELD_CONTROL}>
                      <Select
                        value={formData.companyGstIn || undefined}
                        onValueChange={(value: 'Yes' | 'No') =>
                          setFormData({ ...formData, companyGstIn: value })
                        }
                      >
                        <SelectTrigger id="company_gst_in" className="w-full min-w-0">
                          <SelectValue placeholder="Select" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Yes">Yes</SelectItem>
                          <SelectItem value="No">No</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              ) : null}

              {!isOutstationTravel && !showTravelDetail ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="supporting_doc_choice" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('Supporting Document')}
                    </Label>
                    <div className={CREATE_FIELD_CONTROL}>
                      <Select
                        value={formData.supportingDocument}
                        onValueChange={(value: 'Yes' | 'No') =>
                          setFormData({ ...formData, supportingDocument: value })
                        }
                      >
                        <SelectTrigger id="supporting_doc_choice" className="w-full min-w-0">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Yes">Yes</SelectItem>
                          <SelectItem value="No">No</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              ) : null}

              {!isOutstationTravel &&
              !showTravelDetail &&
              formData.supportingDocument === 'Yes' ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="supporting_file" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('Upload supporting document')}
                    </Label>
                    <div className={cn(CREATE_FIELD_CONTROL, 'flex items-center gap-2')}>
                      <input
                        id="supporting_file"
                        type="file"
                        accept=".doc,.docx,.pdf,.jpg,.jpeg,.png,.xls,.xlsx"
                        onChange={(e) => {
                          const f = e.target.files?.[0] ?? null;
                          if (f && !SUPPORTING_FILE_EXT.test(f.name)) {
                            toast.error(
                              'Invalid file type. Allowed: DOC, DOCX, PDF, JPG, JPEG, PNG, XLS, XLSX',
                            );
                            e.target.value = '';
                            setSelectedFile(null);
                            return;
                          }
                          setSelectedFile(f);
                        }}
                        className={EXPENSE_FILE_INPUT_CLASS}
                      />
                      <Upload className="h-5 w-5 shrink-0 text-gray-400" />
                    </div>
                  </div>
                  <p className={CREATE_FIELD_HINT}>DOC, DOCX, PDF, JPG, JPEG, PNG, XLS, XLSX</p>
                  {selectedFile ? (
                    <p className={CREATE_FIELD_HINT_OK}>✓ {selectedFile.name}</p>
                  ) : null}
                </div>
              ) : null}

              {!isOutstationTravel && showTicketPnr ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="pnr_no" className={CREATE_FIELD_LABEL}>
                      {withRequiredMark('PNR No.')}
                    </Label>
                    <Input
                      id="pnr_no"
                      className={CREATE_FIELD_CONTROL}
                      value={formData.pnrNo}
                      onChange={(e) => setFormData({ ...formData, pnrNo: e.target.value })}
                      placeholder="Enter PNR No."
                    />
                  </div>
                </div>
              ) : null}

              {showTravelDetail && !isOutstationTravel ? (
                <>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="fuel_type" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Fuel Type')}
                      </Label>
                      <div className={CREATE_FIELD_CONTROL}>
                        <Select
                          value={formData.fuelType}
                          onValueChange={(value) => setFormData({ ...formData, fuelType: value })}
                        >
                          <SelectTrigger id="fuel_type" className="w-full min-w-0">
                            <SelectValue placeholder="Select fuel type" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem
                              value={FUEL_TYPE_UNSET}
                              disabled
                              className="text-muted-foreground"
                            >
                              Select fuel type
                            </SelectItem>
                            <SelectItem value="Petrol/Diesel">Petrol/Diesel</SelectItem>
                            <SelectItem value="Electric">Electric</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </div>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="return_type" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Return')}
                      </Label>
                      <Input
                        id="return_type"
                        className={CREATE_FIELD_CONTROL}
                        value={formData.returnType}
                        onChange={(e) => setFormData({ ...formData, returnType: e.target.value })}
                        placeholder="e.g. Mumbai"
                      />
                    </div>
                  </div>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="kilometers" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Kilometers (km)')}
                      </Label>
                      <Input
                        id="kilometers"
                        type="number"
                        step="0.01"
                        min={0}
                        className={CREATE_FIELD_CONTROL}
                        value={formData.kilometers}
                        onChange={(e) => setFormData({ ...formData, kilometers: e.target.value })}
                        placeholder="0"
                      />
                    </div>
                  </div>
                </>
              ) : null}

              {showHotelStay && !isOutstationTravel ? (
                <>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="stay_from" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Date (from)')}
                      </Label>
                      <Input
                        id="stay_from"
                        type="date"
                        className={CREATE_FIELD_CONTROL}
                        value={formData.stayDateFrom}
                        onChange={(e) => setFormData({ ...formData, stayDateFrom: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className={CREATE_FIELD_SHELL}>
                    <div className={CREATE_FIELD_ROW}>
                      <Label htmlFor="stay_to" className={CREATE_FIELD_LABEL}>
                        {withRequiredMark('Date (to)')}
                      </Label>
                      <Input
                        id="stay_to"
                        type="date"
                        className={CREATE_FIELD_CONTROL}
                        value={formData.stayDateTo}
                        onChange={(e) => setFormData({ ...formData, stayDateTo: e.target.value })}
                      />
                    </div>
                  </div>
                </>
              ) : null}

              {!isOutstationTravel ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="amount" className={CREATE_FIELD_LABEL}>
                      {amountFieldLabel(activeCurrency)}
                    </Label>
                    <Input
                      id="amount"
                      type="text"
                      inputMode="decimal"
                      className={cn(CREATE_FIELD_CONTROL, isAutoAmount ? 'bg-gray-50' : '')}
                      placeholder={isAutoAmount ? 'Auto calculated' : '0.00'}
                      value={formData.amount}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (next === '' || AMOUNT_INPUT_PATTERN.test(next)) {
                          setFormData({ ...formData, amount: next });
                        }
                      }}
                      disabled={isAutoAmount}
                      readOnly={isAutoAmount}
                    />
                  </div>
                  {isAutoAmount ? (
                    <p className={CREATE_FIELD_HINT}>
                      Auto-calculated using configured travel rates.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {!isOutstationTravel ? (
                <div className={CREATE_FIELD_SHELL}>
                  <div className={CREATE_FIELD_ROW}>
                    <Label htmlFor="monthYear" className={CREATE_FIELD_LABEL}>
                      Month-Year (Auto-detected)
                    </Label>
                    <Input
                      id="monthYear"
                      value={formData.monthYear}
                      disabled
                      className={cn(CREATE_FIELD_CONTROL, 'bg-gray-50')}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="shrink-0 border-t border-gray-200 bg-white px-6 py-4">
            <DialogFooter className="gap-2 sm:justify-end">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" className="bg-[#007BFF] hover:bg-[#0056b3]">
                Review Record
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
