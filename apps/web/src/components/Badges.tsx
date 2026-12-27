import type { OrderStatus, VegType } from '../types';

export function VegBadge({ vegType, jainFriendly }: { vegType: VegType; jainFriendly?: boolean }) {
  const styles =
    vegType === 'veg'
      ? { border: 'border-emerald-700', dot: 'bg-emerald-700', label: 'Veg' }
      : vegType === 'egg'
        ? { border: 'border-amber-600', dot: 'bg-amber-600', label: 'Egg' }
        : { border: 'border-rose-700', dot: 'bg-rose-700', label: 'Non-Veg' };

  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className={`inline-flex h-4 w-4 items-center justify-center rounded-[3px] border ${styles.border}`}
        title={styles.label}
        aria-label={styles.label}
      >
        <span className={`h-2 w-2 rounded-full ${styles.dot}`} />
      </span>
      {jainFriendly && (
        <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-teal-800 border border-teal-200">
          Jain
        </span>
      )}
    </span>
  );
}

export function SpicePips({ level }: { level: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" title={`Spice level ${level}/5`} aria-label={`Spice level ${level} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={`h-1.5 w-1.5 rounded-full ${
            i <= level ? 'bg-orange-600' : 'bg-stone-200'
          }`}
        />
      ))}
    </span>
  );
}

const STATUS_STYLE: Record<OrderStatus, string> = {
  placed: 'bg-amber-50 text-amber-800 border-amber-200',
  accepted: 'bg-sky-50 text-sky-800 border-sky-200',
  preparing: 'bg-orange-50 text-orange-800 border-orange-200',
  out_for_delivery: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  delivered: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cancelled: 'bg-rose-50 text-rose-800 border-rose-200',
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[status]}`}
    >
      {status.replace(/_/g, ' ')}
    </span>
  );
}
