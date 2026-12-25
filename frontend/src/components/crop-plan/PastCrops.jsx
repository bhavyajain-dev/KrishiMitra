import { History } from "lucide-react";
import { prettyCropName } from "@/lib/cropNames";
import { formatRs, sumRs } from "@/lib/money";

/** Finished crops with what they really yielded, cost and earned. */
export function PastCrops({ plans, expenses, sales }) {
  if (!plans.length) return null;
  const of = (list, plan) => list.filter((x) => String(x.cropPlan) === String(plan.id));
  return (
    <section className="glass mt-6 rounded-2xl p-5 shadow-sm">
      <h2 className="mb-4 flex items-center gap-2 font-display text-sm font-semibold">
        <History className="h-4 w-4 text-primary" /> Past crops
      </h2>
      <ul className="space-y-2">
        {plans.map((p) => {
          const spent = sumRs(of(expenses, p));
          const earned = sumRs(of(sales, p));
          const profit = earned - spent;
          return (
            <li key={p._id} className="rounded-xl border border-border bg-secondary/30 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-semibold">{prettyCropName(p.cropName)}</span>
                <span className="text-[11px] text-muted-foreground">
                  {p.harvestedOn ? new Date(`${p.harvestedOn}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : p.season}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                {[
                  ["Harvested", p.actualYieldKg != null ? `${Number(p.actualYieldKg).toLocaleString("en-IN")} kg` : "—"],
                  ["Spent", `₹${formatRs(spent)}`],
                  ["Sold for", `₹${formatRs(earned)}`],
                  [profit < 0 ? "Loss" : "Profit", earned || spent ? `₹${formatRs(Math.abs(profit))}` : "—"],
                ].map(([label, value], i) => (
                  <div key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className={`mt-0.5 font-semibold ${i === 3 && (earned || spent) ? (profit < 0 ? "text-destructive" : "text-primary") : ""}`}>{value}</dd>
                  </div>
                ))}
              </dl>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[11px] text-muted-foreground">Counts the expenses and sales you linked to each crop.</p>
    </section>
  );
}
