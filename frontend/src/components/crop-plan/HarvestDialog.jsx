import { useState } from "react";
import { toast } from "sonner";
import { Wheat } from "lucide-react";
import { API_URL } from "@/lib/api";
import { useAppData } from "@/lib/AppDataContext";
import { apiErrorMessage } from "@/lib/validation";
import { prettyCropName } from "@/lib/cropNames";
import { dayValue, formatRs } from "@/lib/money";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const field = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none";
const labelCls = "mb-1 block text-xs font-medium text-muted-foreground";

/** Record the harvest, and the sale if there was one, and close the plan. */
export function HarvestDialog({ plan, open, onOpenChange, onDone }) {
  const { token } = useAppData();
  const [form, setForm] = useState({ harvestedOn: dayValue(), yieldKg: "", sold: false, quantityKg: "", price: "", buyer: "" });
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const total = (Number(form.quantityKg) / 100) * Number(form.price);

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (form.sold && Number(form.quantityKg) > Number(form.yieldKg)) {
      toast.error("You cannot sell more than you harvested.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/crop-plans/${plan._id || plan.id}/harvest`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          harvestedOn: form.harvestedOn,
          yieldKg: Number(form.yieldKg),
          ...(form.sold ? { sale: { quantityKg: Number(form.quantityKg), pricePerQuintalRs: Number(form.price), buyer: form.buyer.trim() } } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(apiErrorMessage(data));
      toast.success("Harvest recorded");
      onOpenChange(false);
      onDone?.(data.plan);
    } catch (err) {
      toast.error(err.message || "Could not record the harvest. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Wheat className="h-5 w-5 text-primary" /> Record harvest</DialogTitle>
          <DialogDescription>
            This finishes the crop plan. The farm is then free for the next crop.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm font-semibold">{prettyCropName(plan?.cropName)}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="harvest-date" className={labelCls}>Harvest date</label>
              <input id="harvest-date" type="date" required max={dayValue()} value={form.harvestedOn} onChange={set("harvestedOn")} className={field} />
            </div>
            <div>
              <label htmlFor="harvest-yield" className={labelCls}>Quantity harvested (kg)</label>
              <input id="harvest-yield" type="number" required min="0.01" step="any" value={form.yieldKg} onChange={set("yieldKg")} className={field} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={form.sold} onChange={(e) => setForm((f) => ({ ...f, sold: e.target.checked, quantityKg: f.quantityKg || f.yieldKg }))} className="h-4 w-4 accent-primary" />
            <span>I have sold some of it</span>
          </label>
          {form.sold && (
            <div className="grid gap-3 rounded-xl bg-secondary/30 p-3 sm:grid-cols-2">
              <div>
                <label htmlFor="sale-qty" className={labelCls}>Quantity sold (kg)</label>
                <input id="sale-qty" type="number" required min="0.01" step="any" value={form.quantityKg} onChange={set("quantityKg")} className={field} />
              </div>
              <div>
                <label htmlFor="sale-price" className={labelCls}>Price (₹ per quintal)</label>
                <input id="sale-price" type="number" required min="0.01" step="any" value={form.price} onChange={set("price")} className={field} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="sale-buyer" className={labelCls}>Buyer or mandi (optional)</label>
                <input id="sale-buyer" maxLength={255} value={form.buyer} onChange={set("buyer")} className={field} />
              </div>
              {total > 0 && (
                <p className="text-sm sm:col-span-2"><span className="text-muted-foreground">Total</span> <b>{`₹${formatRs(total)}`}</b></p>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => onOpenChange(false)} className="rounded-lg px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-secondary cursor-pointer">Cancel</button>
            <button type="submit" disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60 cursor-pointer">
              {saving ? "Saving..." : "Save harvest"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
