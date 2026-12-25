"""Stops password guessing on the sign-in and change-password forms.

Wrong passwords are counted for 15 minutes:
- per account and visitor: 5, so one person guessing is stopped quickly;
- per account: 30, so spreading guesses over many addresses stops too;
- per visitor: 50, so one address cannot try many accounts.
A correct password clears the account's own counters. Counts live in Django's
cache, i.e. in memory of the single server process, which is enough here.
"""
from django.core.cache import cache
from rest_framework.response import Response

WINDOW = 15 * 60
LIMITS = (("pair", 5), ("account", 30), ("visitor", 50))


def _keys(account, visitor):
    account = str(account).lower()[:200]
    return {
        "pair": f"login-fail:p:{account}|{visitor}",
        "account": f"login-fail:a:{account}",
        "visitor": f"login-fail:v:{visitor}",
    }


def _safe(key):
    import hashlib
    return "lg:" + hashlib.sha256(key.encode()).hexdigest()


def blocked(account, visitor):
    """A 429 response when there were too many wrong passwords, else None."""
    keys = _keys(account, visitor)
    if any(cache.get(_safe(keys[name]), 0) >= limit for name, limit in LIMITS):
        return Response({
            "message": "Too many wrong passwords. Please wait 15 minutes, or use Forgot password.",
            "retryAfter": WINDOW,
        }, status=429)
    return None


def failed(account, visitor):
    for key in _keys(account, visitor).values():
        key = _safe(key)
        if not cache.add(key, 1, timeout=WINDOW):
            try:
                cache.incr(key)
            except ValueError:  # expired between the two calls
                cache.set(key, 1, timeout=WINDOW)


def succeeded(account, visitor):
    keys = _keys(account, visitor)
    cache.delete_many([_safe(keys["pair"]), _safe(keys["account"])])
