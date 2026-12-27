import { AlertTriangle, X } from 'lucide-react';
import type { CartConflictDetails } from '../types';

interface ConflictModalProps {
  conflict: CartConflictDetails;
  busy: boolean;
  onCancel: () => void;
  onClearAndSwitch: () => void;
}

export function ConflictModal({ conflict, busy, onCancel, onClearAndSwitch }: ConflictModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 text-amber-700">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h2 className="text-base font-semibold text-stone-900">Switch Restaurant?</h2>
          </div>
          <button
            onClick={onCancel}
            aria-label="Keep existing cart"
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-sm leading-relaxed text-stone-600">
          Your cart currently contains items from{' '}
          <span className="font-semibold text-stone-900">
            {conflict.currentRestaurantName} ({conflict.currentRestaurantId})
          </span>
          . Orders can only include dishes from one restaurant at a time.
        </p>
        <p className="mt-2 text-sm text-stone-600">
          Do you want to clear your existing cart to add from{' '}
          <span className="font-semibold text-stone-900">
            {conflict.requestedRestaurantName} ({conflict.requestedRestaurantId})
          </span>
          ?
        </p>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            disabled={busy}
            onClick={onCancel}
            className="rounded-xl border border-stone-200 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
          >
            Keep Current Cart
          </button>
          <button
            disabled={busy}
            onClick={onClearAndSwitch}
            className="rounded-xl bg-[#E85D04] px-4 py-2 text-sm font-semibold text-white hover:bg-[#cf5303] disabled:opacity-60"
          >
            {busy ? 'Switching…' : 'Clear Cart & Switch'}
          </button>
        </div>
      </div>
    </div>
  );
}
