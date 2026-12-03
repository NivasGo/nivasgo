"""OpenTelemetry tracing for the API. Off unless OTEL_EXPORTER_OTLP_ENDPOINT is set.

When on: one span per request (FastAPI) and per SQL statement (psycopg), exported over OTLP/HTTP to
`<endpoint>/v1/traces`. Sampling follows the standard OTEL_TRACES_SAMPLER / OTEL_TRACES_SAMPLER_ARG variables
(e.g. parentbased_traceidratio with 0.1).

No personal data leaves the process: before export every attribute goes through an allow-list (method, route
template, status code, parameterised SQL with %s placeholders, database name). URLs with their values, query
strings, client addresses, user agents, headers and exception messages are dropped; an error keeps only its
type. SQL parameters are never captured (the psycopg instrumentation does not record them).
"""
import logging
from collections.abc import Sequence

from app.config import settings

log = logging.getLogger(__name__)

ALLOWED_ATTRIBUTES = frozenset({
    "http.method", "http.request.method", "http.route", "http.status_code", "http.response.status_code",
    "http.scheme", "url.scheme", "http.flavor", "network.protocol.version",
    "db.system", "db.system.name", "db.name", "db.namespace", "db.statement", "db.query.text", "db.operation",
    "db.operation.name", "error.type", "exception.type",
})
_enabled = False


def _scrub(attributes) -> dict:
    return {k: v for k, v in (attributes or {}).items() if k in ALLOWED_ATTRIBUTES}


def scrubbing_exporter(inner):
    """Wrap a SpanExporter so only allow-listed attributes are exported."""
    from opentelemetry.sdk.trace import Event, ReadableSpan
    from opentelemetry.sdk.trace.export import SpanExporter

    class Scrubbing(SpanExporter):
        def export(self, spans: Sequence[ReadableSpan]):
            clean = [ReadableSpan(
                name=s.name, context=s.context, parent=s.parent, resource=s.resource, attributes=_scrub(s.attributes),
                events=[Event(e.name, _scrub(e.attributes), e.timestamp) for e in s.events], links=(), kind=s.kind,
                status=type(s.status)(s.status.status_code), start_time=s.start_time, end_time=s.end_time,
                instrumentation_scope=s.instrumentation_scope) for s in spans]
            return inner.export(clean)

        def shutdown(self) -> None:
            inner.shutdown()

        def force_flush(self, timeout_millis: int = 30000) -> bool:
            return inner.force_flush(timeout_millis)

    return Scrubbing()


def setup(app, exporter=None) -> bool:
    """Instrument the FastAPI app and psycopg when an endpoint is set (or an exporter is given, in tests).
    Returns True when tracing is on."""
    global _enabled
    endpoint = settings.otel_exporter_otlp_endpoint.strip()
    if not endpoint and exporter is None:
        return False
    from opentelemetry import trace
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
    from opentelemetry.instrumentation.psycopg import PsycopgInstrumentor
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    if exporter is None:
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

        exporter = OTLPSpanExporter(endpoint=endpoint.rstrip("/") + "/v1/traces")
    provider = TracerProvider(resource=Resource.create({
        "service.name": settings.otel_service_name, "deployment.environment": settings.app_env}))
    provider.add_span_processor(BatchSpanProcessor(scrubbing_exporter(exporter)))
    FastAPIInstrumentor.instrument_app(app, tracer_provider=provider, exclude_spans=["receive", "send"],
                                       excluded_urls="/v1/health")
    if not _enabled:
        trace.set_tracer_provider(provider)
        PsycopgInstrumentor().instrument(tracer_provider=provider, enable_commenter=False)
    _enabled = True
    log.info("tracing on (OTLP)")
    return True
