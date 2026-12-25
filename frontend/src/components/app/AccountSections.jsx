import { useState } from "react";
import { toast } from "sonner";
import { Download, Languages, Trash2 } from "lucide-react";
import { API_URL } from "@/lib/api";
import { useAppData } from "@/lib/AppDataContext";
import { apiErrorMessage } from "@/lib/validation";
import { dayValue, downloadText } from "@/lib/money";
import { LANGUAGES, setLanguage, useLanguage } from "@/lib/i18n";

const UNREACHABLE = "Could not reach the server. Please try again.";

function useSaveProfile() {
  const { token, fetchDashboardData } = useAppData();
  return async (body) => {
    const res = await fetch(`${API_URL}/auth/profile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(apiErrorMessage(await res.json().catch(() => ({}))));
    await fetchDashboardData();
  };
}

/** App language, and weather warnings by email. */
export function PreferencesSection() {
  const { userProfile } = useAppData();
  const language = useLanguage();
  const saveProfile = useSaveProfile();
  const [saving, setSaving] = useState(false);

  const save = async (body, undo) => {
    setSaving(true);
    try {
      await saveProfile(body);
      toast.success("Saved");
    } catch (err) {
      undo?.();
      toast.error(err instanceof TypeError ? UNREACHABLE : err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="glass rounded-3xl p-6 sm:p-8">
      <div className="mb-6 flex items-center gap-2">
        <Languages className="h-5 w-5 text-primary" />
        <h2 className="font-display text-lg font-semibold">Language & alerts</h2>
      </div>
      <fieldset disabled={saving}>
        <legend className="mb-2 text-xs font-medium text-muted-foreground">App language</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              lang={l.code}
              data-no-translate
              aria-pressed={language === l.code}
              onClick={() => {
                const before = language;
                setLanguage(l.code);
                save({ language: l.code }, () => setLanguage(before));
              }}
              className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                language === l.code ? "border-primary/50 bg-primary/10 text-primary" : "border-border hover:border-primary/30"
              }`}
            >
              {l.name}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">AI Mitra answers in this language too.</p>
        <label className="mt-6 flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-primary"
            checked={userProfile?.emailAlerts === true}
            onChange={(e) => save({ settings: { emailAlerts: e.target.checked } })}
          />
          <span>
            <span className="block text-sm font-medium">Email me severe weather warnings</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">Heavy rain, strong wind or extreme heat at any of your farms, at most once a day.</span>
          </span>
        </label>
      </fieldset>
    </section>
  );
}

/** Download everything, or delete the account. */
export function YourDataSection() {
  const { token, userProfile, logout } = useAppData();
  const hasPassword = userProfile?.hasPassword !== false;
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const input = "w-full rounded-xl border border-input bg-secondary/40 px-3 py-2.5 text-sm outline-none focus:border-primary/50";

  const run = async (work) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error(err instanceof TypeError ? UNREACHABLE : err.message);
    } finally {
      setBusy(false);
    }
  };

  const download = () => run(async () => {
    const res = await fetch(`${API_URL}/auth/export`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error("Could not prepare your data. Please try again.");
    downloadText(`KrishiMitra-my-data-${dayValue()}.json`, JSON.stringify(await res.json(), null, 2), "application/json");
  });

  const remove = (e) => {
    e.preventDefault();
    run(async () => {
      const res = await fetch(`${API_URL}/auth/delete-account`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ email, ...(hasPassword ? { password } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(apiErrorMessage(data));
      toast.success("Your account and all its data have been deleted.");
      logout();
    });
  };

  return (
    <section className="glass rounded-3xl p-6 sm:p-8">
      <div className="mb-6 flex items-center gap-2">
        <Download className="h-5 w-5 text-primary" />
        <h2 className="font-display text-lg font-semibold">Your data</h2>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">Download your farms, crop plans, expenses, sales and chats as one file.</p>
      <button type="button" onClick={download} disabled={busy} className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold hover:bg-secondary/60 disabled:opacity-60 cursor-pointer">
        Download my data
      </button>

      <div className="mt-8 border-t border-border pt-6">
        {!confirming ? (
          <button type="button" onClick={() => setConfirming(true)} className="flex items-center gap-2 text-sm font-medium text-destructive hover:underline cursor-pointer">
            <Trash2 className="h-4 w-4" /> Delete my account
          </button>
        ) : (
          <form onSubmit={remove} className="space-y-3">
            <p className="text-sm font-semibold text-destructive">Delete your account for good?</p>
            <p className="text-sm text-muted-foreground">
              Your farms, crop plans, expenses, sales, alerts and chats are deleted at once. This cannot be undone.
            </p>
            <div>
              <label htmlFor="delete-email" className="mb-1 block text-xs font-medium text-muted-foreground">Type your email to confirm</label>
              <input id="delete-email" type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
            </div>
            {hasPassword && (
              <div>
                <label htmlFor="delete-password" className="mb-1 block text-xs font-medium text-muted-foreground">Your password</label>
                <input id="delete-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={busy} className="rounded-xl bg-destructive px-4 py-2.5 text-sm font-semibold text-destructive-foreground disabled:opacity-60 cursor-pointer">
                {busy ? "Deleting..." : "Delete my account"}
              </button>
              <button type="button" onClick={() => { setConfirming(false); setEmail(""); setPassword(""); }} className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold cursor-pointer">
                Keep my account
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
