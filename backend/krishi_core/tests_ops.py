"""Daily tasks and rules, harvest and sales, notifications, account safety."""
from datetime import date, datetime, timedelta
from unittest.mock import patch

from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from krishi_core.models import Alert, ChatMessage, CropPlan, Expense, Farm, Notification, Sale, User
from krishi_core.services import daily_checks, task_engine as te

PASSWORD = "Right#Pass123"
TODAY = date(2026, 12, 10)


def task(title="Irrigate", category="irrigation", start=0, end=None, **extra):
    d = TODAY + timedelta(days=start)
    e = TODAY + timedelta(days=start if end is None else end)
    return {"_id": f"t-{title}-{start}", "title": title, "category": category, "date": d.isoformat(),
            "endDate": e.isoformat(), "status": "pending", "priority": "medium", **extra}


def forecast(**day0):
    return [{"date": (TODAY + timedelta(days=i)).isoformat(), "precipitation_sum": 0, "humidity": 50,
             **(day0 if i == 0 else {})} for i in range(5)]


def by_title(tasks, title):
    return next(t for t in tasks if t["title"] == title)


class TaskCalendarTests(SimpleTestCase):
    def test_every_supported_crop_has_dated_tasks(self):
        crops = {r["crop_name"] for r in te._calendar()}
        self.assertEqual(len(crops), 25)
        for crop in crops:
            tasks = te.build_tasks(crop, TODAY)
            self.assertGreater(len(tasks), 5, crop)
            self.assertTrue(all(t["date"] <= t["endDate"] for t in tasks), crop)
            self.assertTrue({t["priority"] for t in tasks} <= te.PRIORITIES, crop)

    def test_names_match_however_they_are_written(self):
        self.assertTrue(te.build_tasks("Chickpea", TODAY))
        self.assertTrue(te.build_tasks("Mung bean", TODAY))
        self.assertEqual(te.build_tasks("Dragonfruit", TODAY), [])

    def test_work_from_before_the_plan_is_not_overdue_or_done(self):
        tasks = te.tasks_for_new_plan("Mustard", TODAY - timedelta(days=40), today=TODAY)
        old = [t for t in tasks if te.to_date(t["endDate"]) < TODAY]
        self.assertTrue(old)
        self.assertEqual({t["status"] for t in old}, {"skipped"})
        self.assertTrue(any(t["status"] == "pending" for t in tasks))

    def test_client_tasks_are_cleaned(self):
        out = te.clean_tasks([{"title": "X", "date": "2026-12-20", "priority": "huge", "evil": 1},
                              {"title": "", "date": "2026-12-20"}, {"title": "No date"}, "junk"])
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["priority"], "medium")
        self.assertNotIn("evil", out[0])


class AdaptiveRuleTests(SimpleTestCase):
    def test_heavy_rain_skips_irrigation_only(self):
        tasks, _, changes = te.adapt_tasks([task(), task("Weed", "weeding")], [], 0, forecast(precipitation_sum=22), TODAY)
        self.assertEqual(by_title(tasks, "Irrigate")["status"], "skipped")
        self.assertEqual(by_title(tasks, "Weed")["status"], "pending")
        self.assertEqual(changes[0]["rule"], "rain")

    def test_light_rain_or_no_forecast_changes_nothing(self):
        for daily in (forecast(precipitation_sum=15), None):
            tasks, _, changes = te.adapt_tasks([task()], [], 0, daily, TODAY)
            self.assertEqual((tasks[0]["status"], changes), ("pending", []))

    def test_farmers_choice_beats_the_rain_rule(self):
        tasks, _, _ = te.adapt_tasks([task(keep=True)], [], 0, forecast(precipitation_sum=40), TODAY)
        self.assertEqual(tasks[0]["status"], "pending")

    def test_overdue_work_moves_later_work_of_the_same_kind_once(self):
        start = [task("Late", start=-8, end=-5), task("Next", start=3), task("Feed", "fertilizer", start=3)]
        tasks, drift, _ = te.adapt_tasks(start, [], 0, None, TODAY)
        self.assertEqual(drift, 5)
        self.assertEqual(by_title(tasks, "Next")["date"], (TODAY + timedelta(days=8)).isoformat())
        self.assertEqual(by_title(tasks, "Feed")["date"], (TODAY + timedelta(days=3)).isoformat())
        again, drift2, changes = te.adapt_tasks(tasks, [], drift, None, TODAY)
        self.assertEqual((again, drift2, changes), (tasks, 5, []))

    def test_three_days_late_is_still_fine(self):
        _, drift, _ = te.adapt_tasks([task("Late", start=-3), task("Next", start=3)], [], 0, None, TODAY)
        self.assertEqual(drift, 0)

    def test_ignored_tasks_cannot_push_the_plan_forever(self):
        tasks, drift = [task("Late", start=-1), task("Next", start=60)], 0
        for i in range(50):
            tasks, drift, _ = te.adapt_tasks(tasks, [], drift, None, TODAY + timedelta(days=i))
        self.assertEqual(drift, te.MAX_DRIFT_DAYS)

    def test_humid_rainy_flowering_makes_scouting_critical(self):
        stages = [{"stage": "Flowering / Reproductive", "plannedDate": "2026-12-01"}]
        scout = task("Scout", "pest_scouting", start=-2, end=5)
        wet = forecast(precipitation_sum=6, humidity=88)
        tasks, _, _ = te.adapt_tasks([scout], stages, 0, wet, TODAY)
        self.assertEqual(tasks[0]["priority"], "critical")
        for milestones, daily in (([], wet), (stages, forecast(humidity=88)), (stages, forecast(precipitation_sum=6))):
            tasks, _, _ = te.adapt_tasks([scout], milestones, 0, daily, TODAY)
            self.assertEqual(tasks[0]["priority"], "medium")


class OpsBase(TestCase):
    def setUp(self):
        cache.clear()
        self.user = self.make_user("a@example.com", "9000000001")
        self.c = APIClient()
        self.c.force_authenticate(self.user)
        self.farm = Farm.objects.create(owner=self.user, name="F", areaAcres=5, location={"lat": 20.0, "lon": 73.8})

    def make_user(self, email, phone):
        return User.objects.create_user(username=email, email=email, phone=phone, password=PASSWORD,
                                        first_name="Asha", isVerified=True)

    def make_plan(self, sown_days_ago=10, crop="Mustard", **extra):
        sow = timezone.now() - timedelta(days=sown_days_ago)
        return CropPlan.objects.create(owner=self.user, farm=self.farm, cropName=crop, season="Rabi", areaAcres=2,
                                       sowingDate=sow, expectedHarvestDate=sow + timedelta(days=120), **extra)

    def post(self, path, body=None, client=None):
        return (client or self.c).post(f"/api{path}", body or {}, format="json")


class PlanTaskApiTests(OpsBase):
    def test_saving_a_plan_keeps_its_tasks(self):
        today = timezone.localdate()
        res = self.post("/chat/sync-plan", {"farmId": self.farm.id, "areaAcres": 2, "syncData": {
            "tasks": [{"title": "Soil Correction", "date": today.isoformat(), "category": "fertilizer"}],
            "cropPlan": {"cropName": "Mustard", "season": "Rabi", "sowingDate": today.isoformat(),
                         "expectedHarvestDate": (today + timedelta(days=120)).isoformat(), "milestones": []}}})
        plan = CropPlan.objects.get()
        self.assertEqual(res.data["tasksSaved"], len(plan.tasks))
        self.assertGreater(len(plan.tasks), 10)
        self.assertIn("Soil Correction", [t["title"] for t in plan.tasks])

    def test_tick_untick_and_errors(self):
        plan = self.make_plan()
        with patch("krishi_core.services.task_engine.farm_daily_forecast", return_value=None):
            tasks = self.post(f"/crop-plans/{plan.id}/adapt").data["plan"]["tasks"]
        tid = next(t["_id"] for t in tasks if t["status"] == "pending")
        url = f"/api/crop-plans/{plan.id}/tasks/{tid}"
        done = self.c.patch(url, {"status": "done"}, format="json").data["plan"]["tasks"]
        self.assertTrue(next(t for t in done if t["_id"] == tid)["completedAt"])
        undone = self.c.patch(url, {"status": "pending"}, format="json").data["plan"]["tasks"]
        self.assertNotIn("completedAt", next(t for t in undone if t["_id"] == tid))
        self.assertEqual(self.c.patch(url, {"status": "nope"}, format="json").status_code, 400)
        self.assertEqual(self.c.patch(f"/api/crop-plans/{plan.id}/tasks/none", {"status": "done"}, format="json").status_code, 404)

    def test_another_farmer_cannot_touch_the_plan(self):
        plan = self.make_plan(tasks=[task()])
        other = APIClient()
        other.force_authenticate(self.make_user("b@example.com", "9000000002"))
        self.assertEqual(other.patch(f"/api/crop-plans/{plan.id}/tasks/{plan.tasks[0]['_id']}", {"status": "done"}, format="json").status_code, 404)
        self.assertEqual(self.post(f"/crop-plans/{plan.id}/harvest", {}, other).status_code, 404)
        self.assertEqual(self.post(f"/crop-plans/{plan.id}/adapt", {}, other).status_code, 404)

    def test_starting_partway_drops_old_jobs_and_marks_stages(self):
        plan = self.make_plan(60)
        sow = timezone.localtime(plan.sowingDate).date()
        plan.milestones = [{"stage": s, "plannedDate": (sow + timedelta(days=d)).isoformat(), "status": "pending"}
                           for s, d in (("Sowing", 0), ("Vegetative Growth", 18), ("Flowering / Reproductive", 54))]
        plan.save()
        res = self.post(f"/crop-plans/{plan.id}/start-daily-schedule", {"startPercent": 50})
        plan.refresh_from_db()
        self.assertEqual(res.data["tasksGenerated"], len(plan.tasks))
        self.assertTrue(all(te.to_date(t["endDate"]) >= sow + timedelta(days=60) for t in plan.tasks))
        self.assertEqual([m["status"] for m in plan.milestones], ["done", "done", "pending"])


class HarvestAndSalesTests(OpsBase):
    def test_harvest_with_a_sale(self):
        plan = self.make_plan(110)
        today = timezone.localdate().isoformat()
        res = self.post(f"/crop-plans/{plan.id}/harvest", {"harvestedOn": today, "yieldKg": 1200, "sale": {
            "quantityKg": 1000, "pricePerQuintalRs": 6000, "buyer": "APMC", "amountRs": 1}})
        self.assertEqual(res.status_code, 200, res.data)
        plan.refresh_from_db()
        self.assertEqual((plan.status, plan.actualYieldKg), ("completed", 1200))
        sale = Sale.objects.get()
        self.assertEqual((sale.amountRs, sale.cropName, sale.owner), (60000, "Mustard", self.user))
        self.assertEqual(self.post(f"/crop-plans/{plan.id}/harvest", {"harvestedOn": today, "yieldKg": 5}).status_code, 400)

    def test_bad_harvest_input_changes_nothing(self):
        plan = self.make_plan(110)
        today = timezone.localdate()
        good = {"harvestedOn": today.isoformat(), "yieldKg": 10}
        for change in ({"yieldKg": 0}, {"yieldKg": "abc"}, {"yieldKg": "nan"}, {"harvestedOn": ""},
                       {"harvestedOn": (today + timedelta(days=1)).isoformat()},
                       {"harvestedOn": (today - timedelta(days=200)).isoformat()},
                       {"sale": {"quantityKg": -1, "pricePerQuintalRs": 10}}, {"sale": "x"}):
            self.assertEqual(self.post(f"/crop-plans/{plan.id}/harvest", {**good, **change}).status_code, 400, change)
        plan.refresh_from_db()
        self.assertEqual((plan.status, Sale.objects.count()), ("active", 0))

    def test_sale_amount_follows_edits_and_farm_filter(self):
        res = self.post("/sales", {"farm": self.farm.id, "cropName": "Onion", "quantityKg": 200, "pricePerQuintalRs": 1500})
        self.assertEqual(res.data["amountRs"], 3000)
        res = self.c.patch(f"/api/sales/{res.data['id']}", {"quantityKg": 400}, format="json")
        self.assertEqual(res.data["amountRs"], 6000)
        self.assertEqual(len(self.c.get(f"/api/sales?farm={self.farm.id}").data), 1)
        self.assertEqual(len(self.c.get("/api/sales?farm=999").data), 0)

    def test_expense_date_can_be_past_but_not_future(self):
        body = {"farm": self.farm.id, "label": "Seed", "category": "seeds", "amountRs": 100}
        res = self.post("/expenses", {**body, "date": "2026-01-05T12:00:00+05:30"})
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(Expense.objects.get().date.date(), date(2026, 1, 5))
        future = (timezone.now() + timedelta(days=2)).isoformat()
        self.assertEqual(self.post("/expenses", {**body, "date": future}).status_code, 400)
        self.assertEqual(self.post("/expenses", body).status_code, 201)
        self.assertEqual(self.c.patch(f"/api/expenses/{res.data['id']}", {"amountRs": 250}, format="json").data["amountRs"], 250)


class DailyCheckTests(OpsBase):
    def storm(self, **extra):
        today = timezone.localdate()
        return [{"date": (today + timedelta(days=i)).isoformat(), "precipitation_sum": 30, "precipitation_probability_max": 90,
                 "wind_speed_max": 10, "temp_max": 30, "humidity": 90, **extra} for i in range(3)]

    def run_with(self, daily, call):
        with patch("krishi_core.services.daily_checks.farm_daily_forecast", return_value=daily):
            return call()

    def test_raises_once_a_day(self):
        self.make_plan()
        self.assertTrue(self.run_with(self.storm(), lambda: self.post("/daily-check")).data["ran"])
        self.assertEqual(Alert.objects.filter(farm=self.farm, title="Heavy rain expected").count(), 1)
        count = Notification.objects.count()
        self.assertGreater(count, 0)
        self.assertFalse(self.run_with(self.storm(), lambda: self.post("/daily-check")).data["ran"])
        self.assertEqual(Notification.objects.count(), count)

    def test_no_forecast_raises_no_weather_alert(self):
        self.run_with(None, lambda: self.post("/daily-check"))
        self.assertEqual(Alert.objects.count(), 0)

    def test_emails_only_farmers_who_asked(self):
        other = self.make_user("b@example.com", "9000000002")
        other.settings = {"emailAlerts": True}
        other.save()
        Farm.objects.create(owner=other, name="G", areaAcres=1)
        with patch("krishi_core.services.email_service.EmailService.send_email", return_value=(True, "")) as send:
            self.assertEqual(self.run_with(self.storm(), daily_checks.run_for_everyone), 2)
        self.assertEqual([c.args[0] for c in send.call_args_list], ["b@example.com"])

    def test_job_endpoint_needs_its_token(self):
        self.assertEqual(self.post("/jobs/daily").status_code, 404)
        with override_settings(JOB_TOKEN="secret"), patch("krishi_core.views_ops.threading.Thread") as thread:
            thread.return_value.start.side_effect = lambda: None
            self.assertEqual(self.c.post("/api/jobs/daily", HTTP_X_JOB_TOKEN="wrong").status_code, 404)
            self.assertEqual(self.c.post("/api/jobs/daily", HTTP_X_JOB_TOKEN="secret").status_code, 202)
        from krishi_core import views_ops
        views_ops._job_lock.release()

    def test_notifications_are_private_and_server_made(self):
        mine = Notification.objects.create(owner=self.user, type="system", title="t", message="m")
        other = APIClient()
        other.force_authenticate(self.make_user("b@example.com", "9000000002"))
        self.assertEqual(len(other.get("/api/notifications").data), 0)
        self.assertEqual(self.post("/notifications", {"type": "system", "title": "x", "message": "y"}).status_code, 405)
        self.assertEqual(self.post("/notifications/read-all").data["updated"], 1)
        mine.refresh_from_db()
        self.assertTrue(mine.isRead)


class AccountSafetyTests(OpsBase):
    def login(self, password, ip="1.1.1.1"):
        return APIClient().post("/api/auth/login", {"email": self.user.email, "password": password},
                                format="json", HTTP_X_FORWARDED_FOR=ip)

    def test_password_guessing_is_stopped(self):
        self.assertEqual([self.login("bad").status_code for _ in range(5)], [401] * 5)
        self.assertEqual(self.login(PASSWORD).status_code, 429)
        self.assertEqual(self.login(PASSWORD, ip="2.2.2.2").status_code, 200)

    def test_guessing_from_many_addresses_is_stopped(self):
        for i in range(30):
            self.login("bad", ip=f"10.0.0.{i}")
        self.assertEqual(self.login(PASSWORD, ip="3.3.3.3").status_code, 429)

    def test_a_correct_password_resets_the_count(self):
        for _ in range(4):
            self.login("bad")
        self.assertEqual(self.login(PASSWORD).status_code, 200)
        self.assertEqual(self.login("bad").status_code, 401)

    def test_changing_the_password_signs_out_other_devices(self):
        phone, laptop = APIClient(), APIClient()
        for c in (phone, laptop):
            c.credentials(HTTP_AUTHORIZATION=f"Bearer {self.login(PASSWORD).data['token']}")
        res = self.post("/auth/change-password", {"oldPassword": PASSWORD, "newPassword": "New#Pass4567"}, laptop)
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(phone.get("/api/auth/me").status_code, 401)
        laptop.credentials(HTTP_AUTHORIZATION=f"Bearer {res.data['token']}")
        self.assertEqual(laptop.get("/api/auth/me").status_code, 200)

    def test_delete_account_needs_email_and_password(self):
        ChatMessage.objects.create(owner=self.user, sessionId="s", role="user", content="hi")
        for body in ({}, {"email": self.user.email}, {"email": "x@example.com", "password": PASSWORD},
                     {"email": self.user.email, "password": "bad"}):
            self.assertEqual(self.post("/auth/delete-account", body).status_code, 400, body)
        self.assertTrue(User.objects.filter(pk=self.user.pk).exists())
        keep = self.make_user("b@example.com", "9000000002")
        self.assertEqual(self.post("/auth/delete-account", {"email": self.user.email, "password": PASSWORD}).status_code, 200)
        self.assertEqual(list(User.objects.all()), [keep])
        self.assertEqual((Farm.objects.count(), ChatMessage.objects.count()), (0, 0))

    def test_export_holds_only_my_data_and_no_password(self):
        other = self.make_user("b@example.com", "9000000002")
        Farm.objects.create(owner=other, name="Secret farm", areaAcres=1)
        res = self.c.get("/api/auth/export")
        self.assertEqual([f["name"] for f in res.data["farms"]], ["F"])
        self.assertNotIn("password", res.data["profile"])

    def test_saving_one_setting_keeps_the_others(self):
        self.user.settings = {"lastDailyCheck": "2026-12-10"}
        self.user.save()
        self.c.patch("/api/auth/profile", {"settings": {"emailAlerts": True}, "language": "hi"}, format="json")
        self.user.refresh_from_db()
        self.assertEqual(self.user.settings, {"lastDailyCheck": "2026-12-10", "emailAlerts": True})

    def test_ai_is_told_the_farmers_language(self):
        from krishi_core.views import _farmer_context
        self.assertNotIn("Reply language", _farmer_context(self.user))
        self.user.language = "gu"
        self.assertIn("Reply language: Gujarati", _farmer_context(self.user))
