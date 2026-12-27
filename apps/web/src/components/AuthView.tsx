import { useState, type FormEvent } from 'react';
import { Sparkles, ShieldCheck, UtensilsCrossed } from 'lucide-react';
import { api, ApiClientError } from '../api';
import { ALLERGENS, CITIES, type DietType, type UserProfile } from '../types';

interface AuthViewProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
}

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState<string>('Bengaluru');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [defaultBudget, setDefaultBudget] = useState<string>('500');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await api.login(email, password);
        onAuthenticated(res.token, res.user);
      } else {
        const budgetNum = defaultBudget.trim() ? Number(defaultBudget) : undefined;
        const res = await api.register({
          email,
          password,
          name,
          address,
          city,
          diet,
          allergens,
          ...(budgetNum ? { defaultBudget: budgetNum } : {}),
        });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to reach the server. Please verify the Commerce API is running.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF9F6] flex flex-col lg:flex-row">
      {/* Left Brand Showcase */}
      <div className="hidden lg:flex lg:w-[46%] flex-col justify-between bg-[#1A1A18] p-12 text-[#FAF9F6]">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E85D04] text-white">
            <Sparkles className="h-5 w-5" />
          </div>
          <span className="text-xl font-semibold tracking-tight">Twiggy Genie</span>
        </div>

        <div className="space-y-6 max-w-md">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight">
            Your safety-first AI food concierge.
          </h1>
          <p className="text-stone-300 text-base leading-relaxed">
            Discover restaurants across 6 Indian cities, personalize dietary and allergen rules, and order with verified backend confirmation over MCP.
          </p>
          <div className="space-y-3 pt-2 text-sm text-stone-300">
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-4 w-4 text-[#F48C06] shrink-0" />
              <span>Fail-closed diet, allergen, budget & confirmation guardrails</span>
            </div>
            <div className="flex items-center gap-3">
              <UtensilsCrossed className="h-4 w-4 text-[#F48C06] shrink-0" />
              <span>120 restaurants & 3,000 curated dishes powered by live PostgreSQL</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-stone-500">
          Allergen tags reflect declared ingredients only and do not guarantee absence of kitchen cross-contact.
        </p>
      </div>

      {/* Right Auth Form */}
      <div className="flex flex-1 items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E85D04] text-white">
              <Sparkles className="h-5 w-5" />
            </div>
            <span className="text-lg font-semibold tracking-tight">Twiggy Genie</span>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-7 shadow-sm">
            <div className="mb-6 flex rounded-xl bg-stone-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition ${
                  mode === 'login' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition ${
                  mode === 'register' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                Create Account
              </button>
            </div>

            {error && (
              <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">Full Name</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Aarav Sharma"
                    className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#E85D04] focus:ring-2 focus:ring-orange-100"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#E85D04] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Password</label>
                <input
                  required
                  type="password"
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter password'}
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#E85D04] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              {mode === 'register' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-stone-600">City</label>
                      <select
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#E85D04]"
                      >
                        {CITIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-stone-600">Budget (₹)</label>
                      <input
                        type="number"
                        min={1}
                        value={defaultBudget}
                        onChange={(e) => setDefaultBudget(e.target.value)}
                        placeholder="500"
                        className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm outline-none focus:border-[#E85D04]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-600">
                      Delivery Address
                    </label>
                    <input
                      required
                      minLength={3}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="100 MG Road, Indiranagar"
                      className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#E85D04]"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-stone-600">
                      Dietary Preference
                    </label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(['veg', 'jain', 'eggetarian', 'nonveg'] as const).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setDiet(d)}
                          className={`rounded-lg border px-2 py-1.5 text-xs font-medium capitalize transition ${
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
                      Allergens to Exclude
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {ALLERGENS.map((a) => {
                        const selected = allergens.includes(a);
                        return (
                          <button
                            key={a}
                            type="button"
                            onClick={() => toggleAllergen(a)}
                            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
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
                </>
              )}

              <button
                disabled={submitting}
                type="submit"
                className="w-full rounded-xl bg-[#E85D04] py-2.5 text-sm font-semibold text-white transition hover:bg-[#cf5303] disabled:opacity-60"
              >
                {submitting
                  ? 'Please wait…'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Create Account & Start Ordering'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
