import { dayValue } from "./money";

/** Whole days from a to b (yyyy-mm-dd). */
export function daysBetween(a, b) {
  return Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000);
}

/**
 * A plan's tasks in the groups a farmer thinks in:
 * overdue (window closed), now (open today), next (starts later),
 * finished (done or skipped, newest first).
 */
export function groupTasks(tasks, today = dayValue()) {
  const groups = { overdue: [], now: [], next: [], finished: [] };
  for (const t of Array.isArray(tasks) ? tasks : []) {
    if (!t?.date) continue;
    const end = t.endDate || t.date;
    if (t.status === "done" || t.status === "skipped") groups.finished.push(t);
    else if (end < today) groups.overdue.push(t);
    else if (t.date <= today) groups.now.push(t);
    else groups.next.push(t);
  }
  groups.finished.reverse();
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  groups.now.sort((a, b) => (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2));
  return groups;
}

/** Share of the plan's tasks that are done; skipped ones don't count. */
export function taskProgress(tasks) {
  const counted = (tasks || []).filter((t) => t.status !== "skipped");
  const done = counted.filter((t) => t.status === "done").length;
  return { done, total: counted.length };
}

export const ACTIVE_PLANS = (plans) => (Array.isArray(plans) ? plans : []).filter((p) => p.status === "active");
export const FINISHED_PLANS = (plans) => (Array.isArray(plans) ? plans : []).filter((p) => p.status === "completed");
