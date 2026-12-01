"""Notifications: one outbox, a template registry, channel adapters (docs/adr/0015)."""
from app.notifications.service import TemplateMissing, drain, notify

__all__ = ["TemplateMissing", "drain", "notify"]
