import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bell, CalendarCheck, ShieldAlert } from "lucide-react";
import { API_URL } from "@/lib/api";
import { useAppData } from "@/lib/AppDataContext";

const when = (iso) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};

/** Bell with the unread count, and a panel of the latest notifications. */
export function NotificationBell() {
  const { notifications = [], setNotifications, openFarmAlerts = [], token } = useAppData();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const unread = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (e.key === "Escape" || (e.type === "pointerdown" && !box.current?.contains(e.target))) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const readAll = async () => {
    const before = notifications;
    setNotifications(before.map((n) => ({ ...n, isRead: true })));
    try {
      const res = await fetch(`${API_URL}/notifications/read-all`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error();
    } catch {
      setNotifications(before);
    }
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-label="Notifications"
        aria-expanded={open}
        className="relative rounded-xl border border-border p-2 text-muted-foreground transition-colors hover:text-foreground hover:bg-accent cursor-pointer"
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-warning px-0.5 text-[9px] font-bold text-warning-foreground">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="fixed inset-x-3 top-16 z-50 max-h-[70dvh] overflow-y-auto rounded-2xl border border-border bg-popover p-3 text-popover-foreground shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-88">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="font-display text-sm font-semibold">Notifications</h2>
            {unread > 0 && (
              <button type="button" onClick={readAll} className="text-[11px] font-medium text-primary hover:underline cursor-pointer">Mark all read</button>
            )}
          </div>
          {notifications.length === 0 ? (
            <p className="px-1 py-6 text-center text-xs text-muted-foreground">
              No notifications yet. Weather warnings and task reminders for your farms appear here.
            </p>
          ) : (
            <ul className="space-y-1">
              {notifications.slice(0, 20).map((n) => {
                const Icon = n.type === "alert" ? ShieldAlert : CalendarCheck;
                return (
                  <li key={n.id}>
                    <Link
                      to={n.type === "alert" ? "/alerts" : "/crop-plan"}
                      onClick={() => setOpen(false)}
                      className={`flex gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-secondary/60 ${n.isRead ? "" : "bg-primary/8"}`}
                    >
                      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${n.type === "alert" ? "text-warning" : "text-primary"}`} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="text-xs font-semibold">{n.title}</span>
                          <span className="shrink-0 text-[10px] text-muted-foreground">{when(n.created_at)}</span>
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{n.message}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          <Link to="/alerts" onClick={() => setOpen(false)} className="mt-2 flex items-center justify-between rounded-xl border border-border px-3 py-2 text-xs font-medium hover:bg-secondary/60">
            <span>Risk Alerts</span>
            <span className="text-muted-foreground">{openFarmAlerts.length}</span>
          </Link>
        </div>
      )}
    </div>
  );
}
