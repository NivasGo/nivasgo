"""Maps and geocoding (search box suggestions, owner address -> point).

MAPS_PROVIDER selects one adapter: simulated (default; our own localities and landmarks only),
google, ola, mappls, or none. The browser map must use the SAME vendor (MAPS_PROVIDER on the web app):
Google's and Mappls' terms forbid showing their results on another vendor's map.

Provider results are not stored: suggestions carry an opaque `ref` (e.g. "google:<place id>") that
is resolved to coordinates only when the person picks it, and those coordinates are used for that
search only (Google allows caching lat/lng for at most 30 days; we keep none).

Every adapter degrades gracefully: on error or missing configuration it returns nothing and records
the failure in integration_events. Endpoints were checked against provider docs (2026-12); items
marked VERIFY in docs/runbooks/go-live-config.md need a call with a live key before launch.
"""
import logging
from dataclasses import dataclass
from typing import Protocol

import httpx2
import psycopg

from app.config import settings
from app.integrations import health

log = logging.getLogger(__name__)
TIMEOUT = 4.0


@dataclass
class Suggestion:
    name: str
    secondary: str | None
    ref: str | None = None          # provider reference, resolved with resolve()
    lat: float | None = None
    lng: float | None = None


class MapsProvider(Protocol):
    name: str

    def autocomplete(self, q: str, *, city: dict) -> list[Suggestion]: ...
    def resolve(self, ref: str) -> tuple[float, float] | None: ...
    def geocode(self, address: str, *, city: dict) -> list[Suggestion]: ...


def _bias(city: dict) -> tuple[float, float]:
    return city.get("lat") or 17.3850, city.get("lng") or 78.4867


class NoMaps:
    """MAPS_PROVIDER=none: our localities/landmarks still work in search; nothing else."""
    name = "none"

    def autocomplete(self, q, *, city):
        return []

    def resolve(self, ref):
        return None

    def geocode(self, address, *, city):
        return []


class SimulatedMaps(NoMaps):
    """Development and tests: geocodes against our own reference data (localities, landmarks), so
    owner onboarding and 'near' searches work without a provider."""
    name = "simulated"

    def __init__(self, conn_factory=None):
        self._conn_factory = conn_factory

    def geocode(self, address, *, city):
        from app.db import open_pool
        text = address.lower()
        with open_pool().connection() as conn:
            rows = conn.execute(
                """SELECT name, ST_Y(p::geometry) AS lat, ST_X(p::geometry) AS lng FROM (
                     SELECT name, centroid AS p FROM localities WHERE city_slug = %(c)s
                     UNION ALL SELECT name, location FROM landmarks WHERE city_slug = %(c)s) x
                   WHERE position(lower(name) IN %(t)s) > 0 ORDER BY length(name) DESC LIMIT 3""",
                {"c": city["slug"], "t": text}).fetchall()
        return [Suggestion(r["name"], city["name"], lat=r["lat"], lng=r["lng"]) for r in rows]


class GoogleMaps:
    """Places API (New) autocomplete + place details; Geocoding API for addresses."""
    name = "google"

    def __init__(self, key: str):
        self.key = key

    def autocomplete(self, q, *, city):
        lat, lng = _bias(city)
        r = httpx2.post(
            "https://places.googleapis.com/v1/places:autocomplete",
            headers={"X-Goog-Api-Key": self.key},
            json={"input": q, "includedRegionCodes": ["in"], "languageCode": "en",
                  "locationBias": {"circle": {"center": {"latitude": lat, "longitude": lng}, "radius": 30000.0}}},
            timeout=TIMEOUT)
        r.raise_for_status()
        out = []
        for s in r.json().get("suggestions", []):
            p = s.get("placePrediction") or {}
            fmt = p.get("structuredFormat") or {}
            if p.get("placeId"):
                out.append(Suggestion((fmt.get("mainText") or {}).get("text") or (p.get("text") or {}).get("text", ""),
                                      (fmt.get("secondaryText") or {}).get("text"), ref=f"google:{p['placeId']}"))
        return out

    def resolve(self, ref):
        r = httpx2.get(f"https://places.googleapis.com/v1/places/{ref}",
                       headers={"X-Goog-Api-Key": self.key, "X-Goog-FieldMask": "location"}, timeout=TIMEOUT)
        r.raise_for_status()
        loc = r.json().get("location") or {}
        return (loc["latitude"], loc["longitude"]) if "latitude" in loc else None

    def geocode(self, address, *, city):
        r = httpx2.get("https://maps.googleapis.com/maps/api/geocode/json",
                       params={"address": f"{address}, {city['name']}", "components": "country:IN",
                               "region": "in", "key": self.key}, timeout=TIMEOUT)
        r.raise_for_status()
        body = r.json()
        if body.get("status") not in ("OK", "ZERO_RESULTS"):
            raise RuntimeError(f"google_{str(body.get('status', 'error')).lower()}")
        return [Suggestion(x["formatted_address"], None, lat=x["geometry"]["location"]["lat"],
                           lng=x["geometry"]["location"]["lng"]) for x in body.get("results", [])[:5]]


class OlaMaps:
    """Ola Maps (Krutrim) Places API with an API key. Response fields follow the Google-style shape
    Ola documents in its examples (predictions[].description / place_id / geometry.location);
    VERIFY with a live key (see go-live-config.md)."""
    name = "ola"
    BASE = "https://api.olamaps.io/places/v1"

    def __init__(self, key: str):
        self.key = key

    def autocomplete(self, q, *, city):
        lat, lng = _bias(city)
        r = httpx2.get(f"{self.BASE}/autocomplete",
                       params={"input": q, "location": f"{lat},{lng}", "api_key": self.key}, timeout=TIMEOUT)
        r.raise_for_status()
        out = []
        for p in r.json().get("predictions", []):
            fmt = p.get("structured_formatting") or {}
            loc = (p.get("geometry") or {}).get("location") or {}
            out.append(Suggestion(fmt.get("main_text") or p.get("description", ""), fmt.get("secondary_text"),
                                  ref=f"ola:{p['place_id']}" if p.get("place_id") else None,
                                  lat=loc.get("lat"), lng=loc.get("lng")))
        return [s for s in out if s.ref or s.lat is not None]

    def resolve(self, ref):
        r = httpx2.get(f"{self.BASE}/details", params={"place_id": ref, "api_key": self.key}, timeout=TIMEOUT)
        r.raise_for_status()
        loc = ((r.json().get("result") or {}).get("geometry") or {}).get("location") or {}
        return (loc["lat"], loc["lng"]) if "lat" in loc else None

    def geocode(self, address, *, city):
        r = httpx2.get(f"{self.BASE}/geocode",
                       params={"address": f"{address}, {city['name']}", "language": "English", "api_key": self.key},
                       timeout=TIMEOUT)
        r.raise_for_status()
        out = []
        for x in r.json().get("geocodingResults", r.json().get("results", []))[:5]:
            loc = (x.get("geometry") or {}).get("location") or {}
            if "lat" in loc:
                out.append(Suggestion(x.get("formatted_address", address), None, lat=loc["lat"], lng=loc["lng"]))
        return out


class MapplsMaps:
    """Mappls (MapmyIndia) with a static access_token. Autosuggest and geocode return an eLoc;
    coordinates come from the place-detail call (VERIFY with a live key)."""
    name = "mappls"
    BASE = "https://search.mappls.com/search"

    def __init__(self, key: str):
        self.key = key

    def autocomplete(self, q, *, city):
        lat, lng = _bias(city)
        r = httpx2.get(f"{self.BASE}/places/autosuggest/json",
                       params={"query": q, "location": f"{lat},{lng}", "region": "IND", "access_token": self.key},
                       timeout=TIMEOUT)
        r.raise_for_status()
        return [Suggestion(s.get("placeName", ""), s.get("placeAddress"), ref=f"mappls:{s['eLoc']}")
                for s in r.json().get("suggestedLocations", []) if s.get("eLoc")]

    def resolve(self, ref):
        r = httpx2.get(f"{self.BASE}/address/place-detail", params={"eloc": ref, "access_token": self.key},
                       timeout=TIMEOUT)
        r.raise_for_status()
        body = r.json()
        lat, lng = body.get("latitude"), body.get("longitude")
        return (float(lat), float(lng)) if lat and lng else None

    def geocode(self, address, *, city):
        r = httpx2.get(f"{self.BASE}/address/geocode",
                       params={"address": f"{address}, {city['name']}", "itemCount": 3, "access_token": self.key},
                       timeout=TIMEOUT)
        r.raise_for_status()
        results = r.json().get("copResults") or []
        results = results if isinstance(results, list) else [results]
        out = []
        for x in results:
            point = self.resolve(x["eLoc"]) if x.get("eLoc") else None
            if point:
                out.append(Suggestion(x.get("formattedAddress", address), None, lat=point[0], lng=point[1]))
        return out


def provider() -> MapsProvider:
    name = settings.maps_provider
    key = settings.maps_api_key
    if name in ("google", "ola", "mappls") and not key:
        health.record("maps", name, False, "not_configured")
        return NoMaps()
    return {"google": lambda: GoogleMaps(key), "ola": lambda: OlaMaps(key), "mappls": lambda: MapplsMaps(key),
            "none": NoMaps, "simulated": SimulatedMaps}.get(name, SimulatedMaps)()


def _safely(fn, adapter: str, default):
    try:
        result = fn()
    except Exception as e:  # network, HTTP or shape errors: degrade, record, never raise
        health.record("maps", adapter, False, health.code_for(e))
        log.warning("maps %s failed: %s", adapter, health.code_for(e))
        return default
    if adapter not in ("none", "simulated"):
        health.record("maps", adapter, True)
    return result


def _city_point(conn: psycopg.Connection, city: dict) -> dict:
    if "lat" in city:
        return city
    row = conn.execute("SELECT ST_Y(centroid::geometry) AS lat, ST_X(centroid::geometry) AS lng FROM cities "
                       "WHERE slug = %s", (city["slug"],)).fetchone()
    return city | (row or {})


def autocomplete(conn: psycopg.Connection, q: str, *, city: dict) -> list[Suggestion]:
    p = provider()
    return _safely(lambda: p.autocomplete(q, city=_city_point(conn, city)), p.name, [])


def resolve(ref: str) -> tuple[float, float] | None:
    vendor, _, value = ref.partition(":")
    p = provider()
    if vendor != p.name or not value:
        return None
    return _safely(lambda: p.resolve(value), p.name, None)


def geocode(conn: psycopg.Connection, address: str, *, city: dict) -> list[Suggestion]:
    p = provider()
    return _safely(lambda: p.geocode(address, city=_city_point(conn, city)), p.name, [])
