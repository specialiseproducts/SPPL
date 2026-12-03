import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';

export type ExpenseExportVersionChoice = 'previous' | 'latest';

interface ExpenseExportVersionModalProps {
  isOpen: boolean;
  previousCount: number;
  latestCount: number;
  monthLabel?: string;
  isSubmitting?: boolean;
  onChoose: (choice: ExpenseExportVersionChoice) => void | Promise<void>;
  onCancel: () => void;
}

export default function ExpenseExportVersionModal({
  isOpen,
  previousCount,
  latestCount,
  monthLabel,
  isSubmitting = false,
  onChoose,
  onCancel,
}: ExpenseExportVersionModalProps) {
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !isSubmitting) onCancel();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose export version</DialogTitle>
          <DialogDescription>
            {monthLabel
              ? `Approved expense records for ${monthLabel} have changed since your last successful export.`
              : 'Approved expense records for this month have changed since your last successful export.'}{' '}
            Choose which version to download.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => void onChoose('previous')}
            className="w-full rounded-md border border-gray-200 bg-white px-4 py-3 text-left transition hover:border-[#007BFF] hover:bg-blue-50 disabled:opacity-60"
          >
            <div className="text-sm font-semibold text-[#212529]">Previously Exported Version</div>
            <div className="mt-1 text-sm text-gray-600">
              {previousCount} record{previousCount === 1 ? '' : 's'} — exact records from your last
              successful export.
            </div>
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => void onChoose('latest')}
            className="w-full rounded-md border border-gray-200 bg-white px-4 py-3 text-left transition hover:border-[#007BFF] hover:bg-blue-50 disabled:opacity-60"
          >
            <div className="text-sm font-semibold text-[#212529]">Latest Version</div>
            <div className="mt-1 text-sm text-gray-600">
              {latestCount} record{latestCount === 1 ? '' : 's'} — all currently eligible approved
              records for this month.
            </div>
          </button>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={isSubmitting} onClick={onCancel}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
