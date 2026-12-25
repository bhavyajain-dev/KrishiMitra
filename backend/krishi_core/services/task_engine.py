"""Daily tasks for a crop plan, and the rules that adapt them.

Tasks come from data/02_crop_task_calendar.csv (one row per job, with the days
from sowing it falls in) and are stored on CropPlan.tasks. adapt_plan() then
adjusts them to real conditions:

1. Rain:  an irrigation task due in the next 2 days is skipped when more
          than 15 mm of rain is forecast for that day. If the farmer sets it
          back to pending, their choice wins.
2. Delay: when an irrigation or fertilizer task is finished late, or is more
          than 3 days overdue, later tasks of the same kind move by the same
          gap (at most MAX_DRIFT_DAYS in total). CropPlan.driftDays keeps the
          total. Other jobs, and the crop's growth stages, keep their dates:
          a late irrigation does not delay flowering.
3. Pests: during flowering, humid and rainy weather makes pest and disease
          scouting critical.

Everything here works on plain dicts and dates, so it is testable without a
database or network. It is safe to run any number of times a day.
"""
import csv
import os
import uuid
from datetime import date, datetime, timedelta
from functools import lru_cache

from django.conf import settings
from django.utils import timezone

RAIN_SKIP_MM = 15
RAIN_LOOKAHEAD_DAYS = 2
OVERDUE_DAYS = 3
MAX_DRIFT_DAYS = 14
HUMID_PCT = 80
DRIFT_CATEGORIES = {"irrigation", "fertilizer"}
SCOUT_CATEGORIES = {"pest_scouting", "disease_scouting"}
STATUSES = {"pending", "done", "skipped"}
PRIORITIES = {"low", "medium", "high", "critical"}


@lru_cache(maxsize=1)
def _calendar():
    path = os.path.join(settings.BASE_DIR, "krishi_core", "data", "02_crop_task_calendar.csv")
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def _key(name):
    return str(name or "").split(" (")[0].strip().lower().replace(" ", "")


def to_date(value):
    """date from a date, datetime (converted to local time) or ISO text."""
    if isinstance(value, datetime):
        return (timezone.localtime(value) if timezone.is_aware(value) else value).date()
    if isinstance(value, date):
        return value
    try:
        return datetime.strptime(str(value)[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def build_tasks(crop_name, sowing, from_day=None):
    """The crop's jobs with calendar dates. from_day drops jobs whose window
    ended before that day of growth."""
    sow = to_date(sowing)
    if sow is None:
        return []
    out = []
    for row in _calendar():
        if _key(row["crop_name"]) != _key(crop_name):
            continue
        start, end = int(float(row["day_from_sowing_start"])), int(float(row["day_from_sowing_end"]))
        if from_day is not None and end < from_day:
            continue
        out.append({
            "_id": f"t-{uuid.uuid4().hex[:10]}",
            "title": row["task"].strip(),
            "description": row["description"].strip(),
            "category": row["task_category"].strip().lower().replace("-", "_").replace(" ", "_"),
            "stage": row["stage"].strip(),
            "priority": row["priority"].strip().lower(),
            "frequency": row["frequency"].strip(),
            "date": (sow + timedelta(days=start)).isoformat(),
            "endDate": (sow + timedelta(days=max(start, end))).isoformat(),
            "status": "pending",
        })
    out.sort(key=lambda t: (t["date"], t["endDate"]))
    return out


def clean_tasks(raw):
    """Tasks sent by the client, reduced to known fields and valid values."""
    out = []
    for t in raw if isinstance(raw, list) else []:
        if not isinstance(t, dict):
            continue
        day, title = to_date(t.get("date")), str(t.get("title") or "").strip()[:200]
        if not day or not title:
            continue
        end = to_date(t.get("endDate")) or day
        priority = str(t.get("priority") or "").lower()
        out.append({
            "_id": f"t-{uuid.uuid4().hex[:10]}",
            "title": title,
            "description": str(t.get("description") or "").strip()[:1000],
            "category": str(t.get("category") or "monitoring").strip().lower()[:50],
            "stage": str(t.get("stage") or "").strip()[:100],
            "priority": priority if priority in PRIORITIES else "medium",
            "frequency": str(t.get("frequency") or "").strip()[:50],
            "date": day.isoformat(),
            "endDate": max(day, end).isoformat(),
            "status": "pending",
        })
    out.sort(key=lambda t: (t["date"], t["endDate"]))
    return out[:300]


def tasks_for_new_plan(crop_name, sowing, extra=None, today=None):
    """Calendar jobs plus the plan's extra ones (fertilizer doses, soil fixes).

    Jobs whose window closed before the plan was made are marked skipped with
    a reason: nobody can know whether they were done, so they must not appear
    as done, or as overdue."""
    today = today or timezone.localdate()
    tasks = build_tasks(crop_name, sowing)
    known = {t["title"] for t in tasks}
    tasks += [t for t in clean_tasks(extra) if t["title"] not in known]
    for t in tasks:
        if to_date(t["endDate"]) < today:
            t.update(status="skipped", note="Before this plan was made")
    tasks.sort(key=lambda t: (t["date"], t["endDate"]))
    return tasks


def _stage_on(milestones, day):
    current = None
    dated = [(to_date(m.get("plannedDate")), m.get("stage")) for m in milestones or [] if isinstance(m, dict)]
    for d, name in sorted((x for x in dated if x[0] and x[1]), key=lambda x: x[0]):
        if d <= day:
            current = name
    return str(current or "")


def _shift_later(tasks, source, days):
    """Move the pending tasks of the same kind that come after `source`."""
    after = source["endDate"]
    moved = 0
    for t in tasks:
        if t is source or t.get("status") != "pending" or t.get("category") != source.get("category"):
            continue
        if t["date"] > after:
            for field in ("date", "endDate"):
                t[field] = (to_date(t[field]) + timedelta(days=days)).isoformat()
            moved += 1
    return moved


def adapt_tasks(tasks, milestones, drift, daily=None, today=None):
    """Apply the three rules. `daily` is the forecast's daily list (or None:
    weather rules are then left out rather than guessed).
    Returns (tasks, drift, changes)."""
    today = today or timezone.localdate()
    tasks = [dict(t) for t in tasks or [] if isinstance(t, dict) and to_date(t.get("date"))]
    changes = []
    rain = {}
    for d in daily or []:
        day = to_date(d.get("date"))
        if day and d.get("precipitation_sum") is not None:
            rain[day] = float(d["precipitation_sum"])

    for t in tasks:
        t.setdefault("status", "pending")
        t.setdefault("endDate", t["date"])

    # 1. Rain replaces irrigation. The task's day is its start, or today when
    #    its window is already open.
    for t in tasks:
        if t["status"] != "pending" or t.get("category") != "irrigation" or t.get("keep"):
            continue
        start, end = to_date(t["date"]), to_date(t["endDate"])
        day = max(start, today)
        mm = rain.get(day)
        # Long windows ("irrigate every 10 days, day 20-60") are not cancelled
        # by one wet day; short ones are.
        if mm is not None and mm > RAIN_SKIP_MM and day <= end and (end - start).days <= 10 \
                and (day - today).days <= RAIN_LOOKAHEAD_DAYS:
            t.update(status="skipped", note=f"{mm:.0f} mm rain forecast for {day:%d %b}")
            changes.append({"rule": "rain", "task": t["title"], "message": f"{t['title']} skipped: {t['note']}."})

    # 2. Delays move later jobs of the same kind.
    for t in tasks:
        if t.get("category") not in DRIFT_CATEGORIES or drift >= MAX_DRIFT_DAYS:
            continue
        end = to_date(t["endDate"])
        if t["status"] == "done":
            finished = to_date(t.get("completedAt")) if t.get("completedAt") else None
            gap = (finished - end).days if finished else 0
        elif t["status"] == "pending":
            gap = (today - end).days
            if gap <= OVERDUE_DAYS:
                gap = 0
        else:
            gap = 0
        extra = min(gap - int(t.get("driftApplied") or 0), MAX_DRIFT_DAYS - drift)
        if extra <= 0:
            continue
        moved = _shift_later(tasks, t, extra)
        t["driftApplied"] = int(t.get("driftApplied") or 0) + extra
        if moved:
            drift += extra
            changes.append({"rule": "delay", "task": t["title"],
                            "message": f"{t['title']} is running {t['driftApplied']} days late, so "
                                       f"{moved} later {t['category']} {'task' if moved == 1 else 'tasks'} moved by {extra} "
                                       f"{'day' if extra == 1 else 'days'}."})

    # 3. Humid, rainy flowering weather makes scouting critical.
    soon = [d for d in daily or [] if to_date(d.get("date")) and 0 <= (to_date(d["date"]) - today).days <= 2]
    humid = any((d.get("humidity") or 0) > HUMID_PCT for d in soon)
    wet = any((d.get("precipitation_sum") or 0) > 1 for d in soon)
    if humid and wet and "flower" in _stage_on(milestones, today).lower():
        for t in tasks:
            if t["status"] == "pending" and t.get("category") in SCOUT_CATEGORIES and t.get("priority") != "critical" \
                    and to_date(t["date"]) <= today + timedelta(days=7) and to_date(t["endDate"]) >= today:
                t.update(priority="critical", note="Humid, rainy weather during flowering")
                changes.append({"rule": "pest", "task": t["title"],
                                "message": f"{t['title']} is now critical: humid, rainy weather during flowering."})

    tasks.sort(key=lambda t: (t["date"], t["endDate"]))
    return tasks, drift, changes


def farm_daily_forecast(farm):
    """The farm's daily forecast with a daily humidity figure, or None."""
    loc = farm.location if isinstance(farm.location, dict) else {}
    if loc.get("lat") is None or loc.get("lon") is None:
        return None
    from .openmeteo_service import OpenMeteoService
    data = OpenMeteoService().get_forecast(loc["lat"], loc["lon"])
    if not data:
        return None
    by_day = {}
    for h in data.get("hourly_forecast") or []:
        if h.get("humidity") is not None:
            by_day.setdefault(str(h.get("time"))[:10], []).append(h["humidity"])
    daily = []
    for d in data.get("daily_forecast") or []:
        values = by_day.get(str(d.get("date"))[:10])
        daily.append({**d, "humidity": sum(values) / len(values) if values else None})
    return daily


def adapt_plan(plan, daily=None, today=None):
    """Create missing tasks, apply the rules, save when something changed.
    Returns the list of changes."""
    if plan.status != "active":
        return []
    before, drift_before = plan.tasks or [], plan.driftDays or 0
    tasks = before or tasks_for_new_plan(plan.cropName, plan.sowingDate, today=today)
    tasks, drift, changes = adapt_tasks(tasks, plan.milestones, drift_before, daily, today)
    if tasks != before or drift != drift_before:
        plan.tasks, plan.driftDays = tasks, drift
        plan.save(update_fields=["tasks", "driftDays", "updated_at"])
    return changes


def set_task_status(plan, task_id, status, today=None):
    """Mark one task pending / done / skipped. Returns the task or None."""
    today = today or timezone.localdate()
    tasks = [dict(t) for t in plan.tasks or []]
    task = next((t for t in tasks if t.get("_id") == task_id), None)
    if task is None:
        return None
    task["status"] = status
    task.pop("note", None)
    task.pop("completedAt", None)
    if status == "done":
        task["completedAt"] = today.isoformat()
    if status == "pending":
        task["keep"] = True  # the farmer wants it: the rain rule leaves it alone
    tasks, drift, _ = adapt_tasks(tasks, plan.milestones, plan.driftDays or 0, None, today)
    plan.tasks, plan.driftDays = tasks, drift
    plan.save(update_fields=["tasks", "driftDays", "updated_at"])
    return next(t for t in tasks if t.get("_id") == task_id)


def due_tasks(plan, today=None, days=0):
    """Pending tasks open today, or starting within `days` days."""
    today = today or timezone.localdate()
    return [t for t in plan.tasks or []
            if t.get("status") == "pending" and to_date(t.get("date"))
            and to_date(t["date"]) <= today + timedelta(days=days)]
