"""OpenTelemetry (app/tracing.py): off unless OTEL_EXPORTER_OTLP_ENDPOINT is set; spans never carry personal data."""
from fastapi import FastAPI
from fastapi.testclient import TestClient
from opentelemetry.instrumentation.psycopg import PsycopgInstrumentor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from app import tracing
from app.config import settings


def test_tracing_is_off_without_an_endpoint(monkeypatch):
    monkeypatch.setattr(settings, "otel_exporter_otlp_endpoint", "")
    assert tracing.setup(FastAPI()) is False


def test_spans_keep_only_allow_listed_attributes():
    exporter = InMemorySpanExporter()
    app = FastAPI()

    @app.get("/v1/things/{thing_id}")
    def thing(thing_id: str, phone: str = ""):
        raise ValueError(f"boom for {phone}")  # an exception message with a value in it

    try:
        assert tracing.setup(app, exporter=exporter) is True
        with TestClient(app, raise_server_exceptions=False) as c:
            c.get("/v1/things/42?phone=%2B919876543210", headers={"User-Agent": "Secret-Agent/1.0"})
        from opentelemetry import trace

        trace.get_tracer_provider().force_flush()
    finally:
        PsycopgInstrumentor().uninstrument()
    spans = exporter.get_finished_spans()
    assert spans
    server = next(s for s in spans if s.attributes.get("http.route"))
    assert server.attributes["http.route"] == "/v1/things/{thing_id}"
    for span in spans:
        assert set(span.attributes) <= tracing.ALLOWED_ATTRIBUTES
        everything = repr(dict(span.attributes)) + repr([dict(e.attributes or {}) for e in span.events])
        for leak in ("9000443210", "42?", "Secret-Agent", "testclient", "boom"):
            assert leak not in everything, leak
