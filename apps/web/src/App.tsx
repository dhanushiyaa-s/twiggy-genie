import { useCallback, useEffect, useState } from 'react';
import {
  Compass,
  LogOut,
  MessageSquare,
  Package,
  ShoppingBag,
  Sparkles,
  User as UserIcon,
  X,
} from 'lucide-react';
import { api, ApiClientError } from './api';
import { AuthView } from './components/AuthView';
import { CartSidebar } from './components/CartSidebar';
import { ChatPanel } from './components/ChatPanel';
import { ConflictModal } from './components/ConflictModal';
import { ExplorePanel } from './components/ExplorePanel';
import { OrdersPanel } from './components/OrdersPanel';
import { ProfileModal } from './components/ProfileModal';
import type {
  Cart,
  CartConflictDetails,
  ChatMessage,
  Order,
  OrderPreview,
  UserProfile,
} from './types';

const TOKEN_STORAGE_KEY = 'twiggy_genie_token';

type ActiveTab = 'chat' | 'explore' | 'orders';

export function App() {
  const [token, setToken] = useState<string | null>(() =>
    sessionStorage.getItem(TOKEN_STORAGE_KEY),
  );
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState<boolean>(Boolean(token));

  const [activeTab, setActiveTab] = useState<ActiveTab>('chat');
  const [cart, setCart] = useState<Cart | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [llmConfigured, setLlmConfigured] = useState<boolean | null>(null);

  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [conflict, setConflict] = useState<CartConflictDetails | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const showToast = useCallback((kind: 'success' | 'error', message: string) => {
    setToast({ kind, message });
    window.setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4000);
  }, []);

  const clearSession = useCallback(() => {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
    setCart(null);
    setPreview(null);
    setOrders([]);
    setMessages([]);
    setActiveTab('chat');
  }, []);

  const refreshCart = useCallback(
    async (activeToken: string) => {
      try {
        const res = await api.getCart(activeToken);
        setCart(res.cart);
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          clearSession();
          showToast('error', 'Your session expired. Please sign in again.');
        }
      }
    },
    [clearSession, showToast],
  );

  const refreshOrders = useCallback(
    async (activeToken: string) => {
      setOrdersLoading(true);
      try {
        const res = await api.listOrders(activeToken);
        setOrders(res.orders);
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          clearSession();
        }
      } finally {
        setOrdersLoading(false);
      }
    },
    [clearSession],
  );

  useEffect(() => {
    api
      .agentHealth()
      .then((h) => setLlmConfigured(h.llmConfigured))
      .catch(() => setLlmConfigured(false));
  }, []);

  useEffect(() => {
    if (!token) {
      setBooting(false);
      return;
    }
    let active = true;
    setBooting(true);
    Promise.all([api.getProfile(token), api.getCart(token), api.listOrders(token)])
      .then(([prof, cartRes, ordRes]) => {
        if (!active) return;
        setUser(prof.user);
        setCart(cartRes.cart);
        setOrders(ordRes.orders);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiClientError && err.status === 401) {
          clearSession();
          showToast('error', 'Your session expired. Please sign in again.');
        } else {
          showToast(
            'error',
            err instanceof Error ? err.message : 'Unable to reach server. Please retry.',
          );
        }
      })
      .finally(() => {
        if (active) setBooting(false);
      });
    return () => {
      active = false;
    };
  }, [token, clearSession]);

  function handleAuthenticated(nextToken: string, nextUser: UserProfile) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
    setToken(nextToken);
    setUser(nextUser);
    setMessages([]);
    setPreview(null);
  }

  async function handleLogout() {
    if (token) {
      try {
        await api.logout(token);
      } catch {
        // Ignore logout errors on expired tokens
      }
    }
    clearSession();
  }

  async function handleAddDish(dishId: string, quantity = 1) {
    if (!token) return;
    try {
      const res = await api.addToCart(token, dishId, quantity);
      setCart(res.cart);
      setPreview(null);
      showToast('success', 'Added to your cart.');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 401) {
          clearSession();
          showToast('error', 'Session expired. Please sign in again.');
          return;
        }
        if (err.code === 'CART_RESTAURANT_CONFLICT' && err.payload) {
          setConflict({
            code: 'CART_RESTAURANT_CONFLICT',
            message: err.message,
            currentRestaurantId: String(err.payload.currentRestaurantId),
            currentRestaurantName: String(err.payload.currentRestaurantName),
            requestedRestaurantId: String(err.payload.requestedRestaurantId),
            requestedRestaurantName: String(err.payload.requestedRestaurantName),
            requiredAction: 'CLEAR_CART_FIRST',
            pendingDish: { dishId, quantity },
          });
          return;
        }
        showToast('error', err.message);
      } else {
        showToast('error', 'Failed to add dish.');
      }
    }
  }

  async function handleConfirmSwitchRestaurant() {
    if (!token || !conflict) return;
    setConflictBusy(true);
    try {
      await api.clearCart(token);
      const res = await api.addToCart(
        token,
        conflict.pendingDish.dishId,
        conflict.pendingDish.quantity,
      );
      setCart(res.cart);
      setPreview(null);
      setConflict(null);
      showToast('success', 'Cart cleared and switched to the new restaurant.');
    } catch (err) {
      showToast('error', err instanceof ApiClientError ? err.message : 'Unable to switch restaurant.');
    } finally {
      setConflictBusy(false);
    }
  }

  async function handleSendChat(text: string) {
    if (!token || streaming) return;

    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: text };
    const assistantId = crypto.randomUUID();
    const assistantPlaceholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      tools: [],
    };

    const nextHistory = [...messages, userMsg].map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setStreaming(true);

    let shouldRefreshCart = false;
    let shouldRefreshOrders = false;

    try {
      await api.streamChat(token, nextHistory, {
        onTextDelta: (chunk) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + chunk } : m)),
          );
        },
        onToolEvent: (event) => {
          if (!event.pending) {
            if (event.toolName === 'add_to_cart' || event.toolName === 'place_order') {
              shouldRefreshCart = true;
            }
            if (event.toolName === 'place_order' || event.toolName === 'cancel_order') {
              shouldRefreshOrders = true;
            }
          }
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantId) return m;
              const existing = m.tools ?? [];
              const idx = existing.findIndex((t) => t.toolCallId === event.toolCallId);
              if (idx >= 0) {
                const updated = [...existing];
                updated[idx] = { ...updated[idx], ...event };
                return { ...m, tools: updated };
              }
              return { ...m, tools: [...existing, event] };
            }),
          );
        },
        onError: (_code, message) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, error: message } : m)),
          );
        },
      });
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        showToast('error', 'Your session expired. Please sign in again.');
        return;
      }
      const message =
        err instanceof ApiClientError
          ? err.message
          : 'Unable to reach Genie agent service. Please verify it is running.';
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, error: message } : m)),
      );
      if (err instanceof ApiClientError && err.code === 'LLM_NOT_CONFIGURED') {
        setLlmConfigured(false);
      }
    } finally {
      setStreaming(false);
      if (shouldRefreshCart) void refreshCart(token);
      if (shouldRefreshOrders) void refreshOrders(token);
    }
  }

  if (booting) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#FAF9F6] text-stone-500 text-sm">
        Loading Twiggy Genie…
      </div>
    );
  }

  if (!token || !user) {
    return <AuthView onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#FAF9F6]">
      {/* Header */}
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-stone-200 bg-white px-4 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E85D04] text-white">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold tracking-tight text-stone-900">
              Twiggy Genie
            </h1>
            <p className="hidden sm:block truncate text-[11px] text-stone-500">
              {user.city} · <span className="capitalize">{user.diet}</span>
              {user.allergens.length > 0 ? ` · No ${user.allergens.join(', ')}` : ''}
              {user.defaultBudget ? ` · ₹${user.defaultBudget} budget` : ''}
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex items-center gap-1 rounded-xl bg-stone-100 p-1">
          {[
            { id: 'chat' as const, label: 'Genie', icon: MessageSquare },
            { id: 'explore' as const, label: 'Explore', icon: Compass },
            { id: 'orders' as const, label: 'Orders', icon: Package },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id === 'orders') void refreshOrders(token);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-white text-stone-900 shadow-sm'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setMobileCartOpen(true)}
            className="relative inline-flex items-center gap-1.5 rounded-xl border border-stone-200 px-3 py-2 text-xs font-medium text-stone-700 lg:hidden"
            aria-label="Open cart"
          >
            <ShoppingBag className="h-4 w-4 text-[#E85D04]" />
            {cart && cart.itemCount > 0 && (
              <span className="rounded-full bg-[#E85D04] px-1.5 text-[10px] font-semibold text-white">
                {cart.itemCount}
              </span>
            )}
          </button>
          <button
            onClick={() => setProfileOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
            aria-label="Open profile"
          >
            <UserIcon className="h-4 w-4" />
            <span className="hidden md:inline">Profile</span>
          </button>
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex flex-1 min-h-0">
        <main className="flex-1 min-w-0">
          {activeTab === 'chat' && (
            <ChatPanel
              user={user}
              messages={messages}
              streaming={streaming}
              llmConfigured={llmConfigured}
              onSend={handleSendChat}
            />
          )}
          {activeTab === 'explore' && (
            <ExplorePanel token={token} city={user.city} onAddDish={handleAddDish} />
          )}
          {activeTab === 'orders' && (
            <OrdersPanel
              token={token}
              orders={orders}
              loading={ordersLoading}
              onRefresh={() => void refreshOrders(token)}
              onToast={showToast}
            />
          )}
        </main>

        {/* Desktop Live Cart Sidebar */}
        <div className="hidden lg:block w-[360px] shrink-0">
          <CartSidebar
            token={token}
            cart={cart}
            preview={preview}
            onCartChanged={setCart}
            onPreviewChanged={setPreview}
            onOrderPlaced={(order) => {
              setOrders((prev) => [order, ...prev]);
              setActiveTab('orders');
            }}
            onToast={showToast}
          />
        </div>
      </div>

      {/* Mobile Cart Drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/40 lg:hidden">
          <div className="relative h-full w-full max-w-sm bg-white shadow-xl">
            <button
              onClick={() => setMobileCartOpen(false)}
              aria-label="Close cart"
              className="absolute right-3 top-3 z-10 rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
            >
              <X className="h-5 w-5" />
            </button>
            <CartSidebar
              token={token}
              cart={cart}
              preview={preview}
              onCartChanged={setCart}
              onPreviewChanged={setPreview}
              onOrderPlaced={(order) => {
                setOrders((prev) => [order, ...prev]);
                setActiveTab('orders');
                setMobileCartOpen(false);
              }}
              onToast={showToast}
            />
          </div>
        </div>
      )}

      {/* Profile Modal */}
      {profileOpen && (
        <ProfileModal
          token={token}
          user={user}
          onClose={() => setProfileOpen(false)}
          onUpdated={(updated) => {
            setUser(updated);
            setPreview(null);
            showToast('success', 'Profile updated.');
          }}
        />
      )}

      {/* Single-Restaurant Conflict Modal */}
      {conflict && (
        <ConflictModal
          conflict={conflict}
          busy={conflictBusy}
          onCancel={() => setConflict(null)}
          onClearAndSwitch={handleConfirmSwitchRestaurant}
        />
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl px-4 py-2.5 text-xs font-medium shadow-lg ${
            toast.kind === 'success'
              ? 'bg-[#1A1A18] text-white'
              : 'bg-rose-700 text-white'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
