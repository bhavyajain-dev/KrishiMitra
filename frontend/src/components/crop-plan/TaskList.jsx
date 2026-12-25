import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { CheckCircle2, Circle, ListChecks, Loader2, MinusCircle, Undo2 } from "lucide-react";
import { API_URL } from "@/lib/api";
import { useAppData } from "@/lib/AppDataContext";
import { apiErrorMessage } from "@/lib/validation";
import { dayValue } from "@/lib/money";
import { daysBetween, groupTasks, taskProgress } from "@/lib/planTasks";

const shortDate = (day) =>
  new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

const PRIORITY = {
  critical: { label: "Critical", style: "bg-destructive/12 text-destructive ring-destructive/30" },
  high: { label: "High", style: "bg-warning/12 text-warning ring-warning/30" },
};

const TABS = [
  { id: "todo", label: "To do" },
  { id: "next", label: "Coming up" },
  { id: "finished", label: "Finished" },
];

/**
 * The plan's jobs, to tick off. `compact` (dashboard) shows only what is open
 * now. onPlan gets the updated plan after every change.
 */
export function TaskList({ plan, onPlan, compact = false }) {
  const { token } = useAppData();
  const [tab, setTab] = useState("todo");
  const [busy, setBusy] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const today = dayValue();
  const groups = useMemo(() => groupTasks(plan?.tasks, today), [plan?.tasks, today]);
  const progress = taskProgress(plan?.tasks);
  const todo = [...groups.overdue, ...groups.now];

  const setStatus = async (task, status) => {
    if (busy) return;
    setBusy(task._id);
    try {
      const res = await fetch(`${API_URL}/crop-plans/${plan._id || plan.id}/tasks/${task._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(apiErrorMessage(data));
      onPlan?.(data.plan);
      if (status === "done") toast.success("Task done");
    } catch (err) {
      toast.error(err.message || "Could not update the task. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const shown = compact ? todo : tab === "todo" ? todo : groups[tab];
  const limit = compact ? 4 : 8;
  const visible = showAll ? shown : shown.slice(0, limit);
  const empty = {
    todo: groups.next.length ? "Nothing to do today. Your next tasks are under Coming up." : "No tasks left for this crop.",
    next: "No upcoming tasks.",
    finished: "Finished and skipped tasks appear here.",
  }[compact ? "todo" : tab];

  return (
    <section className="glass rounded-2xl p-5 shadow-sm" data-testid="task-list">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
          <ListChecks className="h-4 w-4 text-primary" /> {compact ? "Today's tasks" : "Farm tasks"}
        </h2>
        {compact ? (
          <Link to="/crop-plan" className="text-[11px] font-medium text-primary hover:underline">All tasks</Link>
        ) : (
          progress.total > 0 && (
            <span className="text-[11px] text-muted-foreground">{`${progress.done} of ${progress.total} done`}</span>
          )
        )}
      </div>

      {!compact && (
        <div className="mb-4 flex gap-1.5" role="tablist">
          {TABS.map((t) => {
            const count = t.id === "todo" ? todo.length : groups[t.id].length;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => { setTab(t.id); setShowAll(false); }}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  tab === t.id ? "bg-primary text-primary-foreground" : "bg-secondary/60 text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{t.label}</span>
                <span className="opacity-70">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border py-6 text-center text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-2">
          {visible.map((t) => {
            const finished = t.status !== "pending";
            const end = t.endDate || t.date;
            const late = !finished && end < today ? daysBetween(end, today) : 0;
            const pr = !finished && PRIORITY[t.priority];
            return (
              <li key={t._id} className="flex items-start gap-3 rounded-xl border border-border bg-secondary/30 px-3 py-3">
                <button
                  type="button"
                  disabled={busy === t._id}
                  onClick={() => setStatus(t, finished ? "pending" : "done")}
                  aria-label={finished ? `Put back: ${t.title}` : `Mark done: ${t.title}`}
                  title={finished ? "Put back" : "Mark done"}
                  className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary cursor-pointer disabled:opacity-50"
                >
                  {busy === t._id ? <Loader2 className="h-5 w-5 animate-spin" />
                    : t.status === "done" ? <CheckCircle2 className="h-5 w-5 text-primary" />
                    : t.status === "skipped" ? <Undo2 className="h-4 w-4" />
                    : <Circle className="h-5 w-5" />}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`text-sm font-medium ${finished ? "text-muted-foreground line-through" : ""}`}>{t.title}</span>
                    {pr && <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${pr.style}`}>{pr.label}</span>}
                  </div>
                  {t.description && !finished && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t.description}</p>}
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    <span className={late ? "font-semibold text-warning" : ""}>
                      {late ? `${late} ${late === 1 ? "day" : "days"} late`
                        : t.status === "done" ? `Done ${shortDate(t.completedAt || end)}`
                        : t.status === "skipped" ? "Skipped"
                        : end !== t.date ? `${shortDate(t.date)} – ${shortDate(end)}` : shortDate(t.date)}
                    </span>
                    {t.note && <span>{` · ${t.note}`}</span>}
                  </p>
                </div>
                {!finished && (
                  <button
                    type="button"
                    disabled={busy === t._id}
                    onClick={() => setStatus(t, "skipped")}
                    aria-label={`Skip: ${t.title}`}
                    title="Skip"
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground cursor-pointer disabled:opacity-50"
                  >
                    <MinusCircle className="h-4 w-4" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {shown.length > limit && (
        <button
          type="button"
          onClick={() => setShowAll(!showAll)}
          className="mt-3 w-full rounded-lg py-2 text-xs font-medium text-primary hover:bg-primary/5 cursor-pointer"
        >
          {showAll ? "Show fewer" : `Show all ${shown.length}`}
        </button>
      )}
    </section>
  );
}
