import { useState } from 'react';
import { Clock, MapPin, PackageCheck, XCircle } from 'lucide-react';
import { api, ApiClientError } from '../api';
import type { Order, OrderStatus } from '../types';
import { OrderStatusBadge } from './Badges';

const LIFECYCLE_STEPS: OrderStatus[] = [
  'placed',
  'accepted',
  'preparing',
  'out_for_delivery',
  'delivered',
];

interface OrdersPanelProps {
  token: string;
  orders: Order[];
  loading: boolean;
  onRefresh: () => void;
  onToast: (kind: 'success' | 'error', message: string) => void;
}

export function OrdersPanel({ token, orders, loading, onRefresh, onToast }: OrdersPanelProps) {
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  async function confirmCancel() {
    if (!cancelTarget) return;
    setBusyId(cancelTarget.id);
    try {
      await api.cancelOrder(token, cancelTarget.id, cancelReason.trim() || undefined);
      onToast('success', 'Order cancelled.');
      setCancelTarget(null);
      setCancelReason('');
      onRefresh();
    } catch (err) {
      onToast(
        'error',
        err instanceof ApiClientError ? err.message : 'Unable to cancel this order.',
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="h-full overflow-y-auto px-5 py-6 scrollbar-thin">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold text-stone-900">Your Orders</h2>
            <p className="text-xs text-stone-500">Live status tracking and cancellation</p>
          </div>
          <button
            onClick={onRefresh}
            className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-32 animate-pulse rounded-2xl bg-stone-200/70" />
            ))}
          </div>
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white py-16 text-center">
            <PackageCheck className="mb-3 h-8 w-8 text-stone-300" />
            <p className="text-sm font-medium text-stone-700">No orders yet</p>
            <p className="mt-1 text-xs text-stone-500">
              Completed orders will appear here with live status tracking.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => {
              const stepIdx = LIFECYCLE_STEPS.indexOf(order.status);
              return (
                <div
                  key={order.id}
                  className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-semibold text-stone-900">
                          {order.restaurantName}
                        </h3>
                        <OrderStatusBadge status={order.status} />
                      </div>
                      <p className="mt-0.5 text-[11px] font-mono text-stone-400">
                        Order ID: {order.id}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-base font-semibold text-stone-900">₹{order.totalAmount}</p>
                      <p className="text-[11px] text-stone-500">
                        {new Date(order.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  {/* Lifecycle timeline */}
                  {order.status !== 'cancelled' ? (
                    <div className="flex items-center gap-1.5">
                      {LIFECYCLE_STEPS.map((s, idx) => (
                        <div key={s} className="flex flex-1 flex-col gap-1">
                          <div
                            className={`h-1.5 w-full rounded-full ${
                              idx <= stepIdx ? 'bg-[#E85D04]' : 'bg-stone-200'
                            }`}
                          />
                          <span className="hidden sm:block text-[10px] capitalize text-stone-500 truncate">
                            {s.replace(/_/g, ' ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                      <XCircle className="h-4 w-4 shrink-0" />
                      <span>
                        Cancelled{order.cancelReason ? `: ${order.cancelReason}` : '.'}
                      </span>
                    </div>
                  )}

                  <div className="rounded-xl bg-[#FAF9F6] px-3.5 py-2.5 text-xs text-stone-700 space-y-1">
                    {order.items.map((item) => (
                      <div key={item.id} className="flex justify-between gap-2">
                        <span>
                          {item.quantity}× {item.dishName}
                        </span>
                        <span className="font-medium">₹{item.lineTotal}</span>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-stone-500">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" />
                        {order.deliveryAddress}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        ETA {order.etaMinutes} min
                      </span>
                    </div>
                    {order.canCancel && (
                      <button
                        disabled={busyId === order.id}
                        onClick={() => setCancelTarget(order)}
                        className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                      >
                        Cancel Order
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Cancel Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-stone-900">Cancel Order?</h3>
            <p className="text-xs text-stone-600">
              Cancel your order from <strong>{cancelTarget.restaurantName}</strong> (₹
              {cancelTarget.totalAmount}).
            </p>
            <input
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Optional reason (e.g., ordered by mistake)"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-[#E85D04]"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  setCancelTarget(null);
                  setCancelReason('');
                }}
                className="rounded-xl border border-stone-200 px-4 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                Keep Order
              </button>
              <button
                disabled={busyId === cancelTarget.id}
                onClick={confirmCancel}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busyId === cancelTarget.id ? 'Cancelling…' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
