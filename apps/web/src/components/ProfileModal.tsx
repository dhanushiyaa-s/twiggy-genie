import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { api, ApiClientError } from '../api';
import { ALLERGENS, CITIES, type DietType, type UserProfile } from '../types';

interface ProfileModalProps {
  token: string;
  user: UserProfile;
  onClose: () => void;
  onUpdated: (user: UserProfile) => void;
}

export function ProfileModal({ token, user, onClose, onUpdated }: ProfileModalProps) {
  const [name, setName] = useState(user.name ?? '');
  const [address, setAddress] = useState(user.address ?? '');
  const [city, setCity] = useState(user.city);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [defaultBudget, setDefaultBudget] = useState(
    user.defaultBudget !== null ? String(user.defaultBudget) : '',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        city,
        diet,
        allergens,
        defaultBudget: defaultBudget.trim() ? Number(defaultBudget) : null,
      };
      if (name.trim()) payload.name = name.trim();
      payload.address = address.trim() ? address.trim() : null;

      const res = await api.updateProfile(token, payload);
      onUpdated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-6 shadow-xl">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-stone-900">Profile & Preferences</h2>
            <p className="text-xs text-stone-500">
              Your diet, allergen, and budget rules are enforced strictly by the backend.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close profile modal"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-[#E85D04]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm outline-none focus:border-[#E85D04]"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">
              Delivery Address (optional for city-centre fallback)
            </label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder={`${city} (Default City Centre)`}
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-[#E85D04]"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">
              Default Budget (₹ INR)
            </label>
            <input
              type="number"
              min={1}
              value={defaultBudget}
              onChange={(e) => setDefaultBudget(e.target.value)}
              placeholder="No limit"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-[#E85D04]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-stone-600">Diet</label>
            <div className="grid grid-cols-4 gap-2">
              {(['veg', 'jain', 'eggetarian', 'nonveg'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDiet(d)}
                  className={`rounded-xl border px-2 py-2 text-xs font-medium capitalize transition ${
                    diet === d
                      ? 'border-[#E85D04] bg-orange-50 text-[#E85D04]'
                      : 'border-stone-200 text-stone-600 hover:bg-stone-50'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-stone-600">
              Excluded Allergens
            </label>
            <div className="flex flex-wrap gap-2">
              {ALLERGENS.map((a) => {
                const selected = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                      selected
                        ? 'border-rose-300 bg-rose-50 text-rose-800'
                        : 'border-stone-200 text-stone-600 hover:bg-stone-50'
                    }`}
                  >
                    {a.replace('_', ' ')}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-200 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              disabled={saving}
              type="submit"
              className="rounded-xl bg-[#E85D04] px-5 py-2 text-sm font-semibold text-white hover:bg-[#cf5303] disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save Preferences'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
