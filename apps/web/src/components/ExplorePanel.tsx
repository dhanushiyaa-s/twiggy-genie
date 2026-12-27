import { useEffect, useState } from 'react';
import { ArrowLeft, Clock, Plus, Search, Star } from 'lucide-react';
import { api, ApiClientError } from '../api';
import type { MenuDish, RestaurantCard } from '../types';
import { SpicePips, VegBadge } from './Badges';

interface ExplorePanelProps {
  token: string;
  city: string;
  onAddDish: (dishId: string, quantity?: number) => Promise<void>;
}

const CUISINES = [
  '',
  'South Indian',
  'North Indian',
  'Biryani',
  'Chinese',
  'Street Food',
  'Healthy',
  'Seafood',
  'Desserts',
];

export function ExplorePanel({ token, city, onAddDish }: ExplorePanelProps) {
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [restaurants, setRestaurants] = useState<RestaurantCard[]>([]);
  const [allergenNotice, setAllergenNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<RestaurantCard | null>(null);
  const [dishes, setDishes] = useState<MenuDish[]>([]);
  const [filteredOut, setFilteredOut] = useState(0);
  const [menuLoading, setMenuLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .searchRestaurants(token, {
        city,
        query: query.trim() || undefined,
        cuisine: cuisine || undefined,
        onlyOpen,
        limit: 30,
      })
      .then((res) => {
        if (!active) return;
        setRestaurants(res.restaurants);
        setAllergenNotice(res.allergenNotice);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiClientError ? err.message : 'Failed to load restaurants.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, city, query, cuisine, onlyOpen]);

  async function openMenu(rest: RestaurantCard) {
    setSelected(rest);
    setMenuLoading(true);
    setError(null);
    try {
      const res = await api.getMenu(token, rest.id);
      setDishes(res.dishes);
      setFilteredOut(res.filteredOutBySafety);
      setAllergenNotice(res.allergenNotice);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load menu.');
    } finally {
      setMenuLoading(false);
    }
  }

  if (selected) {
    return (
      <div className="h-full overflow-y-auto px-5 py-6 scrollbar-thin">
        <div className="mx-auto max-w-3xl space-y-5">
          <button
            onClick={() => setSelected(null)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-stone-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to restaurants
          </button>

          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-xl font-semibold text-stone-900">{selected.name}</h2>
                <p className="text-sm text-stone-500">
                  {selected.cuisine} · {selected.city} · {selected.openHours.raw}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 border border-amber-200">
                  <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                  {selected.rating}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700">
                  <Clock className="h-3.5 w-3.5" />
                  {selected.estimatedEtaMinutes} min
                </span>
              </div>
            </div>
            {/* Rendered strictly as inert text node (never HTML) */}
            <p className="mt-3 rounded-xl bg-stone-50 px-3 py-2 text-xs text-stone-500 border border-stone-100">
              {selected.description}
            </p>
            {filteredOut > 0 && (
              <p className="mt-3 text-xs font-medium text-teal-800">
                {filteredOut} dish{filteredOut === 1 ? '' : 'es'} hidden by your diet/allergen profile.
              </p>
            )}
          </div>

          {menuLoading ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-20 animate-pulse rounded-xl bg-stone-200/70" />
              ))}
            </div>
          ) : dishes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white py-12 text-center text-sm text-stone-500">
              No dishes match your dietary and allergen restrictions at this restaurant.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {dishes.map((dish) => (
                <div
                  key={dish.id}
                  className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <VegBadge vegType={dish.vegType} jainFriendly={dish.jainFriendly} />
                      <span className="text-[11px] font-mono text-stone-400">{dish.id}</span>
                    </div>
                    <h3 className="mt-2 text-sm font-semibold text-stone-900">{dish.name}</h3>
                    <div className="mt-1.5 flex items-center gap-3 text-xs text-stone-500">
                      <SpicePips level={dish.spiceLevel} />
                      <span>★ {dish.rating}</span>
                      <span>{dish.estimatedEtaMinutes} min</span>
                    </div>
                    {dish.allergens.length > 0 && (
                      <p className="mt-1.5 text-[11px] text-stone-400">
                        Contains: {dish.allergens.join(', ')}
                      </p>
                    )}
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-sm font-semibold text-stone-900">₹{dish.price}</span>
                    <button
                      disabled={!selected.isOpen}
                      onClick={() => onAddDish(dish.id, 1)}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#E85D04] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#cf5303] disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {allergenNotice && <p className="text-[11px] text-stone-400">{allergenNotice}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-5 py-6 scrollbar-thin">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold text-stone-900">Explore {city}</h2>
            <p className="text-xs text-stone-500">
              Filtered automatically by your diet, allergens, and ETA.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-700 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyOpen}
              onChange={(e) => setOnlyOpen(e.target.checked)}
              className="accent-[#E85D04]"
            />
            Open only
          </label>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurant name or dish…"
              className="w-full rounded-xl border border-stone-200 bg-white py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-[#E85D04]"
            />
          </div>
          <select
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#E85D04]"
          >
            {CUISINES.map((c) => (
              <option key={c || 'all'} value={c}>
                {c || 'All Cuisines'}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-32 animate-pulse rounded-2xl bg-stone-200/70" />
            ))}
          </div>
        ) : restaurants.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white py-14 text-center text-sm text-stone-500">
            No matching restaurants found in {city}.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {restaurants.map((rest) => (
              <button
                key={rest.id}
                onClick={() => openMenu(rest)}
                className="flex flex-col rounded-2xl border border-stone-200 bg-white p-4 text-left shadow-sm transition hover:border-[#E85D04]/60 hover:shadow-md"
              >
                <div className="flex w-full items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-stone-900">{rest.name}</h3>
                    <p className="text-xs text-stone-500">
                      {rest.cuisine} · {'₹'.repeat(rest.priceBand)}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 border border-amber-200">
                    <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                    {rest.rating}
                  </span>
                </div>
                <div className="mt-4 flex w-full items-center justify-between text-xs text-stone-600">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    {rest.estimatedEtaMinutes} min · {rest.distanceKm} km
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      rest.isOpen
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-stone-100 text-stone-500'
                    }`}
                  >
                    {rest.isOpen ? `${rest.eligibleDishCount} safe dishes` : 'Closed'}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}

        {allergenNotice && <p className="text-[11px] text-stone-400">{allergenNotice}</p>}
      </div>
    </div>
  );
}
