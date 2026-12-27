import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  ShieldAlert,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { api, ApiClientError } from '../api';
import type { Cart, Order, OrderPreview } from '../types';
import { VegBadge } from './Badges';

interface CartSidebarProps {
  token: string;
  cart: Cart | null;
  preview: OrderPreview | null;
  onCartChanged: (cart: Cart) => void;
  onPreviewChanged: (preview: OrderPreview | null) => void;
  onOrderPlaced: (order: Order) => void;
  onToast: (kind: 'success' | 'error', message: string) => void;
}

export function CartSidebar({
  token,
  cart,
  preview,
  onCartChanged,
  onPreviewChanged,
  onOrderPlaced,
  onToast,
}: CartSidebarProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleQty(itemId: string, nextQty: number) {
    setError(null);
    setBusyId(itemId);
    try {
      const res =
        nextQty <= 0
          ? await api.removeCartItem(token, itemId)
          : await api.updateCartItem(token, itemId, nextQty);
      onCartChanged(res.cart);
      onPreviewChanged(null);
      setHighValueChecked(false);
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Failed to update cart.';
      setError(msg);
      onToast('error', msg);
    } finally {
      setBusyId(null);
    }
  }

  async function handleClear() {
    setError(null);
    setBusyId('clear');
    try {
      const res = await api.clearCart(token);
      onCartChanged(res.cart);
      onPreviewChanged(null);
      setHighValueChecked(false);
      onToast('success', 'Cart cleared.');
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Failed to clear cart.';
      setError(msg);
    } finally {
      setBusyId(null);
    }
  }

  async function handlePreview() {
    setError(null);
    setBusyId('preview');
    setHighValueChecked(false);
    try {
      const res = await api.previewOrder(token);
      onPreviewChanged({ ...res.preview, highValueAcknowledged: false });
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Failed to generate preview.';
      setError(msg);
    } finally {
      setBusyId(null);
    }
  }

  async function handleAcknowledgeHighValue() {
    if (!preview) return;
    setError(null);
    setBusyId('ack');
    try {
      await api.acknowledgeHighValue(token, preview.confirmationId);
      onPreviewChanged({ ...preview, highValueAcknowledged: true });
      onToast('success', 'High-value order (> ₹2,000) confirmed.');
    } catch (err) {
      const msg =
        err instanceof ApiClientError ? err.message : 'Failed to confirm high-value order.';
      setError(msg);
    } finally {
      setBusyId(null);
    }
  }

  async function handlePlaceOrder() {
    if (!preview) return;
    setError(null);
    setBusyId('place');
    try {
      const res = await api.placeOrder(token, preview.confirmationId);
      onOrderPlaced(res.order);
      onPreviewChanged(null);
      setHighValueChecked(false);
      const freshCart = await api.getCart(token);
      onCartChanged(freshCart.cart);
      onToast('success', `Order placed! Tracking ID: ${res.order.id.slice(0, 8)}…`);
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to place order.';
      setError(msg);
    } finally {
      setBusyId(null);
    }
  }

  const isEmpty = !cart || cart.items.length === 0;
  const needsHighValueAck =
    preview !== null &&
    preview.requiresHighValueConfirmation &&
    !preview.highValueAcknowledged;
  const blockedByBudget =
    preview !== null &&
    !preview.withinBudget &&
    !preview.requiresHighValueConfirmation;

  return (
    <aside className="flex h-full flex-col border-l border-stone-200 bg-white">
      <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-5 w-5 text-[#E85D04]" />
          <h2 className="text-base font-semibold text-stone-900">Your Cart</h2>
          {cart && cart.itemCount > 0 && (
            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-[#E85D04]">
              {cart.itemCount}
            </span>
          )}
        </div>
        {!isEmpty && (
          <button
            disabled={busyId === 'clear'}
            onClick={handleClear}
            className="text-xs font-medium text-stone-500 hover:text-rose-700"
          >
            Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 scrollbar-thin">
        {error && (
          <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {error}
          </div>
        )}

        {isEmpty ? (
          <div className="flex h-60 flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-400">
              <ShoppingBag className="h-6 w-6" />
            </div>
            <p className="text-sm font-medium text-stone-700">Your cart is empty</p>
            <p className="mt-1 max-w-[200px] text-xs text-stone-500">
              Ask Genie for recommendations or browse restaurants to add dishes.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl bg-stone-50 px-3.5 py-2.5 border border-stone-200/80">
              <p className="text-xs text-stone-500">Ordering from</p>
              <div className="mt-0.5 flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-stone-900 truncate">
                  {cart.restaurantName}
                </p>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                  {cart.restaurantId}
                </span>
              </div>
            </div>

            <div className="divide-y divide-stone-100">
              {cart.items.map((item) => (
                <div key={item.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <VegBadge vegType={item.vegType} jainFriendly={item.jainFriendly} />
                      <p className="truncate text-sm font-medium text-stone-900">{item.dishName}</p>
                    </div>
                    <p className="mt-0.5 text-xs text-stone-500">₹{item.unitPrice} each</p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <div className="inline-flex items-center rounded-lg border border-stone-200 bg-white">
                      <button
                        disabled={busyId === item.id}
                        onClick={() => handleQty(item.id, item.quantity - 1)}
                        aria-label={`Decrease quantity of ${item.dishName}`}
                        className="p-1.5 text-stone-600 hover:bg-stone-50 disabled:opacity-40"
                      >
                        {item.quantity === 1 ? (
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                        ) : (
                          <Minus className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <span className="min-w-[24px] text-center text-xs font-semibold">
                        {item.quantity}
                      </span>
                      <button
                        disabled={busyId === item.id}
                        onClick={() => handleQty(item.id, item.quantity + 1)}
                        aria-label={`Increase quantity of ${item.dishName}`}
                        className="p-1.5 text-stone-600 hover:bg-stone-50 disabled:opacity-40"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <span className="text-xs font-semibold text-stone-800">₹{item.lineTotal}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Order Preview Panel */}
            {preview && (
              <div className="rounded-2xl border border-stone-200 bg-[#FAF9F6] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-stone-900">Order Preview</h3>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-stone-600">
                    <Clock className="h-3.5 w-3.5" />
                    {preview.eta.totalEtaMinutes} min
                  </span>
                </div>

                <div className="space-y-1.5 text-xs text-stone-600">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>₹{preview.subtotal}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Delivery Fee</span>
                    <span>₹{preview.deliveryFee}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Taxes (5% GST)</span>
                    <span>₹{preview.taxes}</span>
                  </div>
                  <div className="flex justify-between border-t border-stone-200 pt-2 text-sm font-semibold text-stone-900">
                    <span>Total</span>
                    <span>₹{preview.totalAmount}</span>
                  </div>
                </div>

                <p className="text-[11px] text-stone-500">
                  Deliver to: <span className="font-medium text-stone-700">{preview.deliveryAddress}</span>
                </p>

                {!preview.withinBudget && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      Exceeds your ₹{preview.budgetLimit} budget by ₹{preview.budgetExceededBy}.
                      {blockedByBudget && ' Reduce items or update your budget to proceed.'}
                    </span>
                  </div>
                )}

                {preview.requiresHighValueConfirmation && (
                  <div
                    className={`rounded-xl border p-3 text-xs ${
                      preview.highValueAcknowledged
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-orange-300 bg-orange-50 text-orange-950'
                    }`}
                  >
                    {preview.highValueAcknowledged ? (
                      <div className="flex items-center gap-2 font-medium">
                        <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                        <span>High-value order (₹{preview.totalAmount}) explicitly approved.</span>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex items-start gap-2 font-semibold">
                          <ShieldAlert className="h-4 w-4 text-[#E85D04] shrink-0 mt-0.5" />
                          <span>
                            High-Value Order Approval Required (₹{preview.totalAmount} &gt; ₹2,000)
                          </span>
                        </div>
                        <label className="flex items-start gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={highValueChecked}
                            onChange={(e) => setHighValueChecked(e.target.checked)}
                            className="mt-0.5 accent-[#E85D04]"
                          />
                          <span>
                            I explicitly approve placing this order totaling{' '}
                            <strong>₹{preview.totalAmount}</strong>.
                          </span>
                        </label>
                        <button
                          disabled={!highValueChecked || busyId === 'ack'}
                          onClick={handleAcknowledgeHighValue}
                          className="w-full rounded-lg bg-[#1A1A18] py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-40"
                        >
                          {busyId === 'ack'
                            ? 'Recording Approval…'
                            : 'Approve High-Value Order (> ₹2,000)'}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <p className="text-[10px] leading-snug text-stone-400">{preview.allergenNotice}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sticky Footer Actions */}
      {!isEmpty && (
        <div className="border-t border-stone-200 bg-white px-5 py-4 space-y-2.5">
          <div className="flex items-center justify-between text-sm">
            <span className="text-stone-600">Item Subtotal</span>
            <span className="font-semibold text-stone-900">₹{cart.subtotal}</span>
          </div>

          {!preview ? (
            <button
              disabled={busyId === 'preview'}
              onClick={handlePreview}
              className="w-full rounded-xl bg-[#E85D04] py-2.5 text-sm font-semibold text-white transition hover:bg-[#cf5303] disabled:opacity-60"
            >
              {busyId === 'preview' ? 'Calculating Total…' : 'Preview Order'}
            </button>
          ) : (
            <div className="space-y-2">
              <button
                disabled={busyId === 'place' || needsHighValueAck || blockedByBudget}
                onClick={handlePlaceOrder}
                className="w-full rounded-xl bg-[#E85D04] py-2.5 text-sm font-semibold text-white transition hover:bg-[#cf5303] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busyId === 'place'
                  ? 'Placing Order…'
                  : `Confirm & Place Order (₹${preview.totalAmount})`}
              </button>
              <button
                onClick={() => {
                  onPreviewChanged(null);
                  setHighValueChecked(false);
                }}
                className="w-full rounded-xl border border-stone-200 py-2 text-xs font-medium text-stone-600 hover:bg-stone-50"
              >
                Edit Cart
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
