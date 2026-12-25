"""Sales, notifications, the daily check, and the farmer's own account data."""
import threading

from django.conf import settings
from django.db import connection
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from rest_framework import permissions
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response

from . import login_guard
from .models import (Alert, AuthOTP, ChatMessage, CropPlan, Expense, Farm, Notification,
                     Recommendation, Sale)
from .serializers import (AlertSerializer, ChatMessageSerializer, CropPlanSerializer, ExpenseSerializer,
                          FarmSerializer, NotificationSerializer, RecommendationSerializer,
                          SaleSerializer, UserSerializer)
from .services import daily_checks
from .views import OwnerViewSet, get_client_ip


class SaleViewSet(OwnerViewSet):
    queryset = Sale.objects.all().order_by("-date", "-id")
    serializer_class = SaleSerializer


class NotificationViewSet(OwnerViewSet):
    # Made by the server only; the farmer can read, mark read, and delete.
    queryset = Notification.objects.all().order_by("-created_at", "-id")
    serializer_class = NotificationSerializer
    http_method_names = ["get", "patch", "post", "delete", "head", "options"]

    def create(self, request, *args, **kwargs):
        return Response({"message": "Notifications are created by KrishiMitra."}, status=405)

    def list(self, request, *args, **kwargs):
        return Response(self.get_serializer(self.get_queryset()[:50], many=True).data)

    @action(detail=False, methods=["post"], url_path="read-all")
    def read_all(self, request):
        n = self.get_queryset().filter(isRead=False).update(isRead=True, updated_at=timezone.now())
        return Response({"updated": n})


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def daily_check(request):
    """Today's checks for the signed-in farmer (does nothing the second time)."""
    ran = daily_checks.run_for_user(request.user)
    return Response({"ran": ran})


_job_lock = threading.Lock()


@api_view(["POST"])
@permission_classes([permissions.AllowAny])
def daily_job(request):
    """Checks for every farmer, for a scheduler outside the server. Needs the
    X-Job-Token header to match JOB_TOKEN; without JOB_TOKEN it is switched off."""
    token = getattr(settings, "JOB_TOKEN", "")
    if not token or not constant_time_compare(request.headers.get("X-Job-Token", ""), token):
        return Response({"message": "Not found."}, status=404)
    if not _job_lock.acquire(blocking=False):
        return Response({"started": False, "message": "Already running."}, status=202)

    def run():
        try:
            daily_checks.run_for_everyone()
        finally:
            connection.close()
            _job_lock.release()

    # In the background: with many farmers this outlasts a web request.
    threading.Thread(target=run, name="daily-checks", daemon=True).start()
    return Response({"started": True}, status=202)


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def export_account(request):
    """Everything KrishiMitra stores about the signed-in farmer."""
    user = request.user
    parts = {
        "farms": (Farm, FarmSerializer), "cropPlans": (CropPlan, CropPlanSerializer),
        "expenses": (Expense, ExpenseSerializer), "sales": (Sale, SaleSerializer),
        "alerts": (Alert, AlertSerializer), "notifications": (Notification, NotificationSerializer),
        "recommendations": (Recommendation, RecommendationSerializer),
        "chatMessages": (ChatMessage, ChatMessageSerializer),
    }
    data = {"exportedAt": timezone.now(), "profile": UserSerializer(user).data}
    for name, (model, serializer) in parts.items():
        data[name] = serializer(model.objects.filter(owner=user).order_by("id"), many=True).data
    return Response(data)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def delete_account(request):
    """Delete the account and everything in it, for good.

    The farmer types their email, plus their password when they have one, so a
    phone left signed in is not enough to wipe an account."""
    user, ip = request.user, get_client_ip(request)
    typed = request.data.get("email")
    if not isinstance(typed, str) or typed.strip().lower() != (user.email or "").lower():
        return Response({"message": "Type your account's email exactly to confirm."}, status=400)
    if user.has_usable_password():
        stop = login_guard.blocked(user.pk, ip)
        if stop:
            return stop
        password = request.data.get("password")
        if not isinstance(password, str) or not user.check_password(password):
            login_guard.failed(user.pk, ip)
            return Response({"message": "Incorrect password."}, status=400)
    AuthOTP.objects.filter(email__iexact=user.email).delete()
    user.delete()  # farms, plans, expenses, sales, alerts and chats go with it
    return Response({"message": "Your account and all its data have been deleted."})
