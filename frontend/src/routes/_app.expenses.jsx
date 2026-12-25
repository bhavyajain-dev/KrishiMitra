import { inLanguage } from "@/lib/i18n";
import { currentSeason, inSeason } from "@/lib/season";
import { API_URL } from "@/lib/api";
import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect, useCallback, useMemo } from "react";
import { Plus, Wallet, AlertCircle, Trash2, Pencil, Download, HandCoins, Scale } from "lucide-react";
import { useAppData } from "@/lib/AppDataContext";
import { PageHeader } from "@/components/app/AppShell";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { toast } from "sonner";
import { apiErrorMessage } from "@/lib/validation";
import { prettyCropName } from "@/lib/cropNames";
import { dayToIso, dayValue, downloadText, formatRs, sumRs, toCsv } from "@/lib/money";

export const Route = createFileRoute("/_app/expenses")({
  head: () => ({
    meta: [
      { title: "Expenses & Sales — KrishiMitra" },
      {
        name: "description",
        content: "Track what each farm costs and earns: expenses by category, sales, and profit for the season.",
      },
    ],
  }),
  component: ExpensesPage,
});

const COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
];

const CATEGORIES = [
  ["seeds", "Seeds"], ["fertilizer", "Fertilizer"], ["pesticide", "Pesticide"], ["labor", "Labor"],
  ["irrigation", "Irrigation"], ["equipment", "Equipment"], ["transport", "Transport"], ["other", "Other"],
];
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES);

const MAX_RS = 100000000;
const inputCls = (bad) =>
  `w-full rounded-lg border bg-secondary/40 px-3 py-2 text-xs outline-none focus:border-primary/50 ${bad ? "border-destructive" : "border-input"}`;

const positive = (v, max) => Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) <= max;

const emptyExpense = (cropPlan = "") => ({ label: "", category: "seeds", amountRs: "", day: dayValue(), cropPlan });
const emptySale = (plan) => ({
  cropName: plan ? prettyCropName(plan.cropName) : "", quantityKg: "", pricePerQuintalRs: "", buyer: "", day: dayValue(),
  cropPlan: plan ? String(plan.id) : "",
});

function FieldError({ text }) {
  if (!text) return null;
  return (
    <p className="mt-1 flex items-center gap-1 text-[11px] leading-tight text-destructive">
      <AlertCircle className="h-3 w-3 shrink-0" /><span>{text}</span>
    </p>
  );
}

function CropSelect({ plans, value, onChange }) {
  if (!plans.length) return null;
  return (
    <select aria-label="Crop" value={value} onChange={onChange} className={inputCls(false)}>
      <option value="">No crop</option>
      {plans.map((p) => (
        <option key={p.id} value={String(p.id)}>{`${prettyCropName(p.cropName)} · ${p.season}`}</option>
      ))}
    </select>
  );
}

function ExpensesPage() {
  const { activeFarmId, activeFarm, token, fetchScoped } = useAppData();
  const [expenses, setExpenses] = useState([]);
  const [sales, setSales] = useState([]);
  const [plans, setPlans] = useState([]);
  const [tab, setTab] = useState("expenses");
  const [period, setPeriod] = useState("season");
  const [form, setForm] = useState(emptyExpense());
  const [saleForm, setSaleForm] = useState(emptySale());
  const [editingId, setEditingId] = useState(null); // expense or sale, by tab
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const growing = plans.filter((p) => p.status === "active");
  const onlyCrop = growing.length === 1 ? growing[0] : null;
  const pickable = plans.filter((p) => p.status !== "abandoned");

  const load = useCallback(async () => {
    if (!token || !activeFarmId) return;
    try {
      const [e, s, p] = await Promise.all([fetchScoped("/expenses"), fetchScoped("/sales"), fetchScoped("/crop-plans")]);
      setExpenses(Array.isArray(e) ? e : []);
      setSales(Array.isArray(s) ? s : []);
      setPlans(Array.isArray(p) ? p : []);
    } catch {
      toast.error("Could not load your expenses. Please try again.");
    }
  }, [token, activeFarmId, fetchScoped]);

  useEffect(() => {
    // Never show one farm's money under another farm's name.
    setExpenses([]); setSales([]); setPlans([]); setEditingId(null); setErrors({});
    load();
  }, [load]);

  // Start new entries on the crop that is growing now.
  const onlyCropId = onlyCrop ? String(onlyCrop.id) : "";
  useEffect(() => {
    setForm(emptyExpense(onlyCropId));
    setSaleForm(emptySale(onlyCrop));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmId, onlyCropId]);

  const change = (setter) => (key) => (e) => {
    const value = e.target.value;
    setter((f) => ({ ...f, [key]: value }));
    setErrors((p) => (p[key] ? { ...p, [key]: "" } : p));
  };
  const onExpense = change(setForm);
  const onSale = change(setSaleForm);

  const stopEditing = () => {
    setEditingId(null);
    setErrors({});
    setForm(emptyExpense(onlyCropId));
    setSaleForm(emptySale(onlyCrop));
  };

  const save = async (kind, body, done) => {
    if (!activeFarmId) {
      toast.error("Add a farm first, then record expenses for it.");
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/${kind}${editingId ? `/${editingId}` : ""}`, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(editingId ? body : { ...body, farm: activeFarmId }),
      });
      if (!res.ok) throw new Error(apiErrorMessage(await res.json().catch(() => ({}))));
      stopEditing();
      await load();
      toast.success(done);
    } catch (err) {
      toast.error(err instanceof TypeError ? "Could not reach the server. Please try again." : err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const submitExpense = (e) => {
    e.preventDefault();
    const bad = {};
    if (!form.label.trim()) bad.label = "Description is required";
    if (!form.amountRs) bad.amountRs = "Amount is required";
    else if (!positive(form.amountRs, Infinity)) bad.amountRs = "Amount must be greater than 0";
    else if (Number(form.amountRs) > MAX_RS) bad.amountRs = "Amount cannot exceed ₹10,00,00,000";
    if (!form.day) bad.day = "Choose a date";
    else if (form.day > dayValue()) bad.day = "The date cannot be in the future";
    setErrors(bad);
    if (Object.keys(bad).length) return;
    const original = expenses.find((x) => x.id === editingId);
    save("expenses", {
      label: form.label.trim(), category: form.category, amountRs: Number(form.amountRs), cropPlan: form.cropPlan || null,
      // Keep the original time unless the day was changed.
      ...(original && dayValue(original.date) === form.day ? {} : { date: dayToIso(form.day) }),
    }, editingId ? "Expense updated" : "Expense recorded");
  };

  const submitSale = (e) => {
    e.preventDefault();
    const bad = {};
    if (!saleForm.cropName.trim()) bad.cropName = "Enter what you sold";
    if (!positive(saleForm.quantityKg, 10000000)) bad.quantityKg = "Enter the quantity in kg";
    if (!positive(saleForm.pricePerQuintalRs, 10000000)) bad.pricePerQuintalRs = "Enter the price per quintal";
    if (!saleForm.day) bad.day = "Choose a date";
    else if (saleForm.day > dayValue()) bad.day = "The date cannot be in the future";
    setErrors(bad);
    if (Object.keys(bad).length) return;
    const original = sales.find((x) => x.id === editingId);
    save("sales", {
      cropName: saleForm.cropName.trim(), quantityKg: Number(saleForm.quantityKg), pricePerQuintalRs: Number(saleForm.pricePerQuintalRs),
      buyer: saleForm.buyer.trim(), cropPlan: saleForm.cropPlan || null,
      ...(original && dayValue(original.date) === saleForm.day ? {} : { date: dayToIso(saleForm.day) }),
    }, editingId ? "Sale updated" : "Sale recorded");
  };

  const startEditing = (x) => {
    setErrors({});
    setEditingId(x.id);
    const crop = x.cropPlan ? String(x.cropPlan) : "";
    if (tab === "expenses") {
      setForm({ label: x.label, category: x.category, amountRs: String(x.amountRs), day: dayValue(x.date), cropPlan: crop });
    } else {
      setSaleForm({ cropName: x.cropName, quantityKg: String(x.quantityKg), pricePerQuintalRs: String(x.pricePerQuintalRs), buyer: x.buyer || "", day: dayValue(x.date), cropPlan: crop });
    }
    document.getElementById("money-form")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const remove = async (x) => {
    const kind = tab;
    const name = kind === "expenses" ? x.label : x.cropName;
    if (!window.confirm(inLanguage(`Delete "${name}" (₹${formatRs(x.amountRs)})?`))) return;
    setDeletingId(x.id);
    try {
      const res = await fetch(`${API_URL}/${kind}/${x.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok && res.status !== 404) throw new Error();
      (kind === "expenses" ? setExpenses : setSales)((prev) => prev.filter((r) => r.id !== x.id));
      if (editingId === x.id) stopEditing();
      toast.success(kind === "expenses" ? "Expense deleted" : "Sale deleted");
    } catch {
      toast.error("Could not delete it. Please try again.");
    } finally {
      setDeletingId(null);
    }
  };

  const shownExpenses = useMemo(() => (period === "season" ? inSeason(expenses) : expenses), [expenses, period]);
  const shownSales = useMemo(() => (period === "season" ? inSeason(sales) : sales), [sales, period]);
  const spent = sumRs(shownExpenses);
  const earned = sumRs(shownSales);
  const profit = earned - spent;
  const rows = tab === "expenses" ? shownExpenses : shownSales;

  const byCategory = useMemo(() => {
    const cats = {};
    shownExpenses.forEach((x) => { cats[x.category] = (cats[x.category] || 0) + (Number(x.amountRs) || 0); });
    return Object.entries(cats)
      .map(([key, value]) => ({ name: CATEGORY_LABEL[key] || "Other", value }))
      .sort((a, b) => b.value - a.value);
  }, [shownExpenses]);

  const planName = (id) => {
    const p = plans.find((x) => String(x.id) === String(id));
    return p ? prettyCropName(p.cropName) : "";
  };

  const exportCsv = () => {
    const table = [
      ["Date", "Type", "Description", "Category", "Crop", "Quantity (kg)", "Price (Rs/quintal)", "Buyer", "Spent (Rs)", "Earned (Rs)"],
      ...[
        ...shownExpenses.map((x) => ({ x, sale: false })),
        ...shownSales.map((x) => ({ x, sale: true })),
      ]
        .sort((a, b) => new Date(a.x.date) - new Date(b.x.date))
        .map(({ x, sale }) => sale
          ? [dayValue(x.date), "Sale", x.cropName, "", planName(x.cropPlan), x.quantityKg, x.pricePerQuintalRs, x.buyer, "", x.amountRs]
          : [dayValue(x.date), "Expense", x.label, CATEGORY_LABEL[x.category] || x.category, planName(x.cropPlan), "", "", "", x.amountRs, ""]),
      ["", "Total", "", "", "", "", "", "", spent, earned],
    ];
    const farm = (activeFarm?.name || "farm").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-");
    downloadText(`KrishiMitra-${farm}-${dayValue()}.csv`, toCsv(table));
  };

  const saleTotal = (Number(saleForm.quantityKg) / 100) * Number(saleForm.pricePerQuintalRs);
  const periodLabel = period === "season" ? currentSeason().label : "All time";

  return (
    <div>
      <PageHeader
        title="Expenses & Sales"
        subtitle={`${periodLabel} · ${activeFarm?.name || "No farm selected"}`}
        action={
          <>
            <div className="flex rounded-xl border border-border p-0.5">
              {[["season", "This season"], ["all", "All time"]].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={period === id}
                  onClick={() => setPeriod(id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${period === id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={exportCsv}
              disabled={!shownExpenses.length && !shownSales.length}
              className="flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-semibold hover:bg-secondary/60 disabled:opacity-50 cursor-pointer disabled:cursor-default"
            >
              <Download className="h-3.5 w-3.5" /> Download (Excel)
            </button>
          </>
        }
      />

      <section className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        {[
          { icon: Wallet, label: "Spent", value: `₹${formatRs(spent)}`, hint: `${shownExpenses.length} ${shownExpenses.length === 1 ? "entry" : "entries"}` },
          { icon: HandCoins, label: "Earned", value: `₹${formatRs(earned)}`, hint: `${shownSales.length} ${shownSales.length === 1 ? "sale" : "sales"}` },
          {
            icon: Scale, label: profit < 0 ? "Loss so far" : "Profit", value: earned || spent ? `₹${formatRs(Math.abs(profit))}` : "—",
            hint: earned ? "Sales minus expenses" : "Record a sale to see your profit",
            tone: earned ? (profit < 0 ? "text-destructive" : "text-primary") : "", wide: true,
          },
        ].map(({ icon: Icon, label, value, hint, tone = "", wide }) => (
          <div key={label} className={`glass rounded-2xl p-4 sm:p-5 ${wide ? "col-span-2 sm:col-span-1" : ""}`}>
            <div className="flex items-center gap-2 text-xs text-muted-foreground"><Icon className="h-3.5 w-3.5 text-primary" /> {label}</div>
            <div className={`mt-2 font-display text-xl font-bold sm:text-2xl ${tone}`}>{value}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">{hint}</div>
          </div>
        ))}
      </section>

      <div className="mb-4 flex gap-1.5" role="tablist">
        {[["expenses", "Expenses"], ["sales", "Sales"]].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => { setTab(id); stopEditing(); }}
            className={`rounded-full px-4 py-1.5 text-sm font-medium cursor-pointer ${tab === id ? "bg-primary text-primary-foreground" : "bg-secondary/60 text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>

      <section id="money-form" className="glass mb-5 rounded-2xl p-5">
        <h2 className="mb-3 font-display text-sm font-semibold">
          {tab === "expenses" ? (editingId ? "Edit expense" : "Add expense") : editingId ? "Edit sale" : "Add sale"}
        </h2>
        {tab === "expenses" ? (
          <form onSubmit={submitExpense} noValidate className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <input aria-label="What did you spend on?" value={form.label} onChange={onExpense("label")} placeholder="What did you spend on?" maxLength={255} className={inputCls(errors.label)} />
              <FieldError text={errors.label} />
            </div>
            <select aria-label="Category" value={form.category} onChange={onExpense("category")} className={inputCls(false)}>
              {CATEGORIES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <div>
              <input aria-label="Amount in rupees" type="number" min="0.01" step="any" inputMode="decimal" value={form.amountRs} onChange={onExpense("amountRs")} placeholder="₹ Amount" className={inputCls(errors.amountRs)} />
              <FieldError text={errors.amountRs} />
            </div>
            <div>
              <input aria-label="Date" type="date" max={dayValue()} value={form.day} onChange={onExpense("day")} className={inputCls(errors.day)} />
              <FieldError text={errors.day} />
            </div>
            <CropSelect plans={pickable} value={form.cropPlan} onChange={onExpense("cropPlan")} />
            <FormButtons editing={editingId} busy={isSubmitting} onCancel={stopEditing} />
          </form>
        ) : (
          <form onSubmit={submitSale} noValidate className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div>
              <input aria-label="What did you sell?" value={saleForm.cropName} onChange={onSale("cropName")} placeholder="What did you sell?" maxLength={100} className={inputCls(errors.cropName)} />
              <FieldError text={errors.cropName} />
            </div>
            <div>
              <input aria-label="Quantity (kg)" type="number" min="0.01" step="any" inputMode="decimal" value={saleForm.quantityKg} onChange={onSale("quantityKg")} placeholder="Quantity (kg)" className={inputCls(errors.quantityKg)} />
              <FieldError text={errors.quantityKg} />
            </div>
            <div>
              <input aria-label="₹ per quintal" type="number" min="0.01" step="any" inputMode="decimal" value={saleForm.pricePerQuintalRs} onChange={onSale("pricePerQuintalRs")} placeholder="₹ per quintal" className={inputCls(errors.pricePerQuintalRs)} />
              <FieldError text={errors.pricePerQuintalRs} />
            </div>
            <input aria-label="Buyer or mandi (optional)" value={saleForm.buyer} onChange={onSale("buyer")} placeholder="Buyer or mandi (optional)" maxLength={255} className={inputCls(false)} />
            <div>
              <input aria-label="Date" type="date" max={dayValue()} value={saleForm.day} onChange={onSale("day")} className={inputCls(errors.day)} />
              <FieldError text={errors.day} />
            </div>
            <CropSelect plans={pickable} value={saleForm.cropPlan} onChange={onSale("cropPlan")} />
            {saleTotal > 0 && (
              <p className="text-sm sm:col-span-2 lg:col-span-6"><span className="text-muted-foreground">Total</span> <b>{`₹${formatRs(saleTotal)}`}</b></p>
            )}
            <FormButtons editing={editingId} busy={isSubmitting} onCancel={stopEditing} />
          </form>
        )}
      </section>

      <div className={`grid gap-5 ${tab === "expenses" ? "lg:grid-cols-3" : ""}`}>
        {tab === "expenses" && (
          <section className="glass rounded-2xl p-5">
            <h2 className="font-display text-sm font-semibold">Category breakdown</h2>
            {byCategory.length === 0 ? (
              <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">No data yet</div>
            ) : (
              <div className="mx-auto h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={byCategory} dataKey="value" nameKey="name" innerRadius={52} outerRadius={75} paddingAngle={3} strokeWidth={0}>
                      {byCategory.map((c, i) => <Cell key={c.name} fill={COLORS[i % COLORS.length]} />)}
                    </Pie>
                    <Tooltip
                      formatter={(v) => `₹${formatRs(v)}`}
                      contentStyle={{ background: "var(--color-popover)", border: "1px solid var(--color-border)", borderRadius: 12, fontSize: 12, color: "var(--color-popover-foreground)" }}
                      itemStyle={{ color: "var(--color-popover-foreground)" }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
            <div className="space-y-2">
              {byCategory.map((c, i) => (
                <div key={c.name} className="flex items-center gap-2.5 text-xs">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} />
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{c.name}</span>
                  <span className="font-semibold">{`₹${formatRs(c.value)}`}</span>
                  <span className="w-10 text-right text-[10px] text-muted-foreground">{`${Math.round((c.value / spent) * 100)}%`}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className={`glass rounded-2xl p-5 ${tab === "expenses" ? "lg:col-span-2" : ""}`}>
          <h2 className="mb-4 font-display text-sm font-semibold">{tab === "expenses" ? "Recent expenses" : "Recent sales"}</h2>
          {rows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
              {tab === "expenses" ? "No expenses for this period. Add one above." : "No sales for this period. Add one above when you sell your crop."}
            </p>
          ) : (
            <ul className="space-y-2">
              {rows.map((x) => {
                const d = new Date(x.date);
                const name = tab === "expenses" ? x.label : x.cropName;
                const crop = planName(x.cropPlan);
                return (
                  <li
                    key={x.id}
                    className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border bg-secondary/30 px-3 py-3 sm:px-4 ${editingId === x.id ? "border-primary/60" : "border-border"}`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{name}</div>
                      <div className="mt-0.5 flex flex-wrap gap-x-1.5 text-[11px] text-muted-foreground">
                        <span>{d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
                        {tab === "expenses" ? (
                          <><span>·</span><span>{CATEGORY_LABEL[x.category] || x.category}</span></>
                        ) : (
                          <><span>·</span><span>{`${Number(x.quantityKg).toLocaleString("en-IN")} kg × ₹${formatRs(x.pricePerQuintalRs)}/quintal`}</span>{x.buyer && <><span>·</span><span>{x.buyer}</span></>}</>
                        )}
                        {crop && tab === "expenses" && <><span>·</span><span>{crop}</span></>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <span className="mr-1.5 font-display text-sm font-bold">{`₹${formatRs(x.amountRs)}`}</span>
                      <button type="button" onClick={() => startEditing(x)} aria-label={`Edit ${name}`} title="Edit" className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer">
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => remove(x)} disabled={deletingId === x.id} aria-label={`Delete ${name}`} title="Delete" className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50 cursor-pointer">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function FormButtons({ editing, busy, onCancel }) {
  return (
    <div className="flex gap-2 sm:col-span-2 lg:col-span-6 lg:justify-end">
      {editing && (
        <button type="button" onClick={onCancel} className="flex-1 rounded-lg border border-border px-4 py-2 text-xs font-semibold sm:flex-none cursor-pointer">Cancel</button>
      )}
      <button type="submit" disabled={busy} className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60 sm:flex-none cursor-pointer">
        {!editing && <Plus className="h-4 w-4" />} <span>{busy ? "Saving..." : editing ? "Save changes" : "Add"}</span>
      </button>
    </div>
  );
}
