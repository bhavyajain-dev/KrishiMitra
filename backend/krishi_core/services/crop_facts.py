"""Real per-crop numbers for the Recommendations page.

Duration, ideal soil pH, season and target yield come from the ICAR-based
crop profile (data/01_crop_profile.csv, 25 crops). Prices come from real
mandi records (data.gov.in, stored in MarketPrice). Nothing is invented: a
crop that isn't in the profile, or has no recent mandi price, gets None and
the page shows "—".
"""
import statistics
from datetime import timedelta

from django.utils import timezone

from krishi_core.services.crop_profile import _profiles

# 1 hectare = 2.471 acres; target_yield in the profile is quintals per hectare.
ACRES_PER_HA = 2.47105

# Crop name -> data.gov.in commodity name (as stored in MarketPrice).
MANDI_COMMODITY = {
    "potato": "Potato",
    "fennel": "Soanf",
    "chickpea": "Bengal Gram(Gram)(Whole)",
    "tomato": "Tomato",
    "banana": "Banana",
    "barley": "Barley(Jau)",
    "maize": "Maize",
    "mustard": "Mustard",
    "guar": "Guar Seed(Cluster Beans Seed)",
    "castor": "Castor Seed",
    "sunflower": "Sunflower/Sunflower Seed",
    "sesame": "Sesamum(Sesame,Gingelly,Til)",
    "cotton": "Cotton",
    "groundnut": "Groundnut",
    "chilli": "Dry Chillies",
    "wheat": "Wheat",
    "sugarcane": "Sugarcane",
    "mungbean": "Green Gram(Moong)(Whole)",
    "turmeric": "Turmeric",
    "bajra": "Bajra(Pearl Millet/Cumbu)",
    "soybean": "Soyabean",
    "onion": "Onion",
    "uradbean": "Black Gram(Urd Beans)(Whole)",
    "rice": "Paddy(Common)",
    "pigeonpea": "Red gram/Arhar/Tur(whole)",
}

# Names used elsewhere in the app -> profile key.
_ALIASES = {
    "chana": "chickpea", "gram": "chickpea", "paddy": "rice", "pearl millet": "bajra",
    "soyabean": "soybean", "mung bean": "mungbean", "moong": "mungbean",
    "urad bean": "uradbean", "urad": "uradbean", "pigeon pea": "pigeonpea",
    "arhar": "pigeonpea", "tur": "pigeonpea", "pigeonpeas": "pigeonpea",
    "chili": "chilli", "saunf": "fennel", "soanf": "fennel", "jowar": None,
}


def crop_key(name):
    """'Chickpea (Chana)' / 'ChickPea' / 'Rice (Paddy)' -> profile key or None."""
    raw = str(name or "").strip().lower()
    if not raw:
        return None
    profiles = _profiles()
    candidates = [raw, raw.split(" (")[0].strip(), raw.replace(" ", "")]
    if "(" in raw:
        candidates.append(raw.split("(", 1)[1].rstrip(")").strip())
    for c in candidates:
        if c in profiles:
            return c
        alias = _ALIASES.get(c)
        if alias and alias in profiles:
            return alias
    return None


def crop_facts(name):
    """Real profile facts for a crop, or None if the crop isn't profiled."""
    key = crop_key(name)
    if not key:
        return None
    p = _profiles()[key]
    try:
        target_q_ha = float(p["target_yield"])
        return {
            "key": key,
            "season": str(p["season"]).strip().lower(),
            "durationDays": int(float(p["harvest_days"])),
            "phRange": (float(p["ideal_ph_min"]), float(p["ideal_ph_max"])),
            "yieldKgPerAcre": target_q_ha * 100 / ACRES_PER_HA,
            "droughtTolerance": str(p.get("drought_tolerance") or "").strip().lower(),
        }
    except (TypeError, ValueError, KeyError):
        return None


def soil_ph_match(ph, ph_range, org_carbon=0.5):
    """0-100 score: 100 inside the crop's ideal pH range, falling 20 points
    per pH unit away from its middle outside it."""
    if ph is None or not ph_range:
        return None
    lo, hi = ph_range
    score = 100 if lo <= ph <= hi else max(0, 100 - abs(ph - (lo + hi) / 2) * 20)
    return round(min(100, score * (1 + (org_carbon - 0.5) * 0.3)))


def mandi_price(name, state=None, days=60):
    """Median modal mandi price (Rs per quintal) of the crop over the last
    `days` days, in the farm's state when it has enough records, else all
    India. Returns dict(perQuintal, scope, records) or None."""
    key = crop_key(name)
    commodity = MANDI_COMMODITY.get(key) if key else None
    if not commodity:
        return None
    from krishi_core.models import MarketPrice
    since = timezone.now() - timedelta(days=days)
    base = MarketPrice.objects.filter(commodity=commodity, parsedDate__gte=since, modal_price__gt=0)
    try:
        if state:
            local = list(base.filter(state__iexact=state).values_list("modal_price", flat=True)[:2000])
            if len(local) >= 3:
                return {"perQuintal": round(statistics.median(local)), "scope": state, "records": len(local)}
        prices = list(base.values_list("modal_price", flat=True)[:5000])
    except Exception:
        return None
    if len(prices) < 3:
        return None
    return {"perQuintal": round(statistics.median(prices)), "scope": "India", "records": len(prices)}


def crop_numbers(name, ph, org_carbon, area_acres, state=None):
    """Soil match, yield, duration and income for one recommendation card.
    Every value is real (crop profile / mandi records) or None."""
    facts = crop_facts(name)
    price = mandi_price(name, state)
    yield_kg = round(facts["yieldKgPerAcre"] * area_acres) if facts else None
    income = round(yield_kg / 100 * price["perQuintal"]) if (yield_kg and price) else None
    return {
        "soilMatchPct": soil_ph_match(ph, facts["phRange"], org_carbon) if facts else None,
        "expectedYieldKg": yield_kg,
        "durationDays": facts["durationDays"] if facts else None,
        # Gross income at the current mandi price. There is no real data on
        # each farm's costs, so no profit figure is claimed.
        "expectedIncomeRs": income,
        "mandiPrice": price,
        "expectedMarginRs": None,
    }
