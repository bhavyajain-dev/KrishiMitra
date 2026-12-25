"""The once-a-day look at a farmer's farms: weather risks, task changes and
work due, turned into Risk Alerts and notifications.

It runs in two ways, because the free server sleeps when nobody uses it:
- when the farmer opens the app (POST /api/daily-check), and
- for every farmer at once from a scheduler outside the server
  (POST /api/jobs/daily with the JOB_TOKEN; see .github/workflows/daily-checks.yml).
Both are limited to one run per farmer per day, so nothing is sent twice.
"""
import html
import logging

from django.db import transaction
from django.utils import timezone

from ..models import Alert, CropPlan, Farm, Notification, User
from .task_engine import adapt_plan, due_tasks, farm_daily_forecast, to_date

logger = logging.getLogger(__name__)


def severe_weather(day):
    """Alerts for one forecast day (same limits as the Weather page), as
    (severity, risk score, title, message)."""
    out = []
    rain = day.get("precipitation_probability_max")
    wind = day.get("wind_speed_max")
    temp = day.get("temp_max")
    if rain is not None and rain >= 80 and (day.get("precipitation_sum") or 0) >= 10:
        out.append(("warning", 60, "Heavy rain expected",
                    f"{rain:.0f}% chance of rain today ({day['precipitation_sum']:.0f} mm). "
                    "Delay spraying and irrigation, and check drainage."))
    if wind is not None and wind >= 35:
        out.append(("warning", 60, "High wind advisory",
                    f"Winds up to {wind:.0f} km/h today. Avoid spraying and secure loose structures."))
    if temp is not None and temp >= 42:
        out.append(("critical", 85, "Extreme heat warning",
                    f"Up to {temp:.0f}°C today. Irrigate more often and protect young crops."))
    return out


def _claim_today(user, today):
    """True for the first caller today; the row lock stops two tabs both running."""
    with transaction.atomic():
        row = User.objects.select_for_update().get(pk=user.pk)
        settings = dict(row.settings or {})
        if settings.get("lastDailyCheck") == today.isoformat():
            return False
        settings["lastDailyCheck"] = today.isoformat()
        row.settings = settings
        row.save(update_fields=["settings"])
    user.settings = settings
    return True


def _notify(user, kind, title, message, ref_model="", ref_id=""):
    return Notification.objects.create(owner=user, type=kind, title=title[:255], message=message,
                                       refModel=ref_model or None, refId=str(ref_id) if ref_id else None)


def check_farm(user, farm, today):
    """Run the checks for one farm. Returns the alerts raised."""
    daily = farm_daily_forecast(farm)
    raised = []
    now_day = next((d for d in daily or [] if to_date(d.get("date")) == today), None)
    for severity, score, title, message in severe_weather(now_day) if now_day else []:
        if Alert.objects.filter(farm=farm, category="weather", title=title, created_at__date=today).exists():
            continue
        alert = Alert.objects.create(owner=user, farm=farm, category="weather", severity=severity,
                                     riskScorePct=score, title=title, message=message)
        _notify(user, "alert", f"{farm.name}: {title}", message, "Alert", alert.id)
        raised.append(alert)

    for plan in CropPlan.objects.filter(farm=farm, status="active"):
        changes = adapt_plan(plan, daily, today)
        if changes:
            _notify(user, "schedule", f"{farm.name}: {plan.cropName} tasks updated",
                    " ".join(c["message"] for c in changes[:4]), "CropPlan", plan.id)
        for m in plan.milestones or []:
            if isinstance(m, dict) and to_date(m.get("plannedDate")) == today and m.get("stage"):
                _notify(user, "schedule", f"{farm.name}: {m['stage']} starts today",
                        f"{plan.cropName} enters {m['stage']} today.", "CropPlan", plan.id)
        starting = [t for t in due_tasks(plan, today) if to_date(t["date"]) == today]
        if starting:
            names = ", ".join(t["title"] for t in starting[:3])
            more = f" and {len(starting) - 3} more" if len(starting) > 3 else ""
            _notify(user, "schedule",
                    f"{farm.name}: {len(starting)} new {'task' if len(starting) == 1 else 'tasks'} today",
                    f"{plan.cropName}: {names}{more}.", "CropPlan", plan.id)
    return raised


def run_for_user(user, email=False):
    """Today's checks for one farmer. Returns False when already done today."""
    today = timezone.localdate()
    if not _claim_today(user, today):
        return False
    raised = []
    for farm in Farm.objects.filter(owner=user, isActive=True):
        try:
            raised += [(farm, a) for a in check_farm(user, farm, today)]
        except Exception:  # one farm's problem must not stop the others
            logger.exception("Daily check failed for farm %s", farm.id)
    if email and raised and (user.settings or {}).get("emailAlerts") is True and user.email:
        _send_email(user, raised)
    return True


def _send_email(user, raised):
    from .email_service import EmailService
    lines = [f"{farm.name}: {a.title}. {a.message}" for farm, a in raised]
    items = "".join(f"<li>{html.escape(line)}</li>" for line in lines)
    EmailService.send_email(
        user.email, "KrishiMitra: weather alert for your farm",
        f"<p>Namaste {html.escape(user.first_name or 'farmer')},</p><ul>{items}</ul>"
        "<p>You can turn these emails off in Settings &amp; Profile.</p>",
        "\n".join(lines) + "\n\nYou can turn these emails off in Settings & Profile.")


def run_for_everyone():
    """Every farmer who has an active farm. Returns how many were checked."""
    done = 0
    for user in User.objects.filter(is_active=True, farms__isActive=True).distinct().iterator():
        try:
            done += bool(run_for_user(user, email=True))
        except Exception:
            logger.exception("Daily check failed for user %s", user.pk)
    return done
