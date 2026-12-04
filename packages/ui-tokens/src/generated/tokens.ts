// Generated from src/tokens.json by scripts/generate.mjs. Do not edit.
export const tokens = {
  "color": {
    "ink": "#0E2236",
    "ink-hover": "#22405F",
    "ink-muted": "#4C5666",
    "ink-subtle": "#6A7280",
    "accent": "#E2583E",
    "accent-text": "#B63A22",
    "available": "#1E7A46",
    "available-bg": "#E8F3EC",
    "warn": "#B26A00",
    "warn-bg": "#FFF4E0",
    "warn-text": "#8A5300",
    "danger": "#C62828",
    "danger-bg": "#FDECEA",
    "surface": "#FFFFFF",
    "surface-subtle": "#F5F6F8",
    "line": "#E6E7EA",
    "line-input": "#8C939E",
    "focus": "#2D4BE0",
    "scrim": "rgba(9, 16, 30, 0.55)",
    "on-ink-muted": "rgba(255, 255, 255, 0.72)",
    "on-ink-line": "rgba(255, 255, 255, 0.16)",
    "accent-on-ink": "#F07A62",
    "overlay-strong": "rgba(9, 16, 30, 0.74)",
    "overlay-mid": "rgba(9, 16, 30, 0.5)",
    "overlay-soft": "rgba(9, 16, 30, 0.08)",
    "on-ink-border": "rgba(255, 255, 255, 0.35)",
    "accent-on-photo": "#FFD3C6",
    "accent-tint": "#FDECE7",
    "band-strong": "rgba(9, 16, 30, 0.82)",
    "band-mid": "rgba(9, 16, 30, 0.55)",
    "band-soft": "rgba(9, 16, 30, 0.15)"
  },
  "radius": {
    "control": 12,
    "card": 12,
    "photo": 18,
    "panel": 24,
    "hero": 28,
    "chip": 999,
    "search": 20
  },
  "type": {
    "display": {
      "size": 34,
      "lineHeight": 36,
      "web": "min(clamp(2.125rem, 1.1rem + 2.6vw, 4rem), 6.4vh)",
      "webLineHeight": 1.05,
      "maxSize": 64,
      "heading": true,
      "stretch": 112
    },
    "band": {
      "size": 34,
      "lineHeight": 38,
      "web": "clamp(2.25rem, 1.6rem + 1.6vw, 3rem)",
      "webLineHeight": 1.08,
      "maxSize": 48,
      "heading": true,
      "stretch": 112
    },
    "h1": {
      "size": 28,
      "lineHeight": 32,
      "web": "clamp(1.75rem, 1.2rem + 1.6vw, 2.75rem)",
      "webLineHeight": 1.15,
      "maxSize": 44,
      "heading": true,
      "stretch": 108
    },
    "h2": {
      "size": 24,
      "lineHeight": 30,
      "web": "clamp(1.5rem, 1.1rem + 1.2vw, 2.125rem)",
      "webLineHeight": 1.2,
      "maxSize": 34,
      "heading": true,
      "stretch": 108
    },
    "h3": {
      "size": 18,
      "lineHeight": 24,
      "web": "clamp(1.125rem, 1rem + 0.4vw, 1.375rem)",
      "webLineHeight": 1.3,
      "maxSize": 22,
      "heading": true,
      "stretch": 106
    },
    "lead": {
      "size": 16,
      "lineHeight": 25,
      "web": "clamp(1rem, 0.95rem + 0.3vw, 1.125rem)",
      "webLineHeight": 1.55,
      "maxSize": 18,
      "heading": false
    },
    "value": {
      "size": 17,
      "lineHeight": 24,
      "web": "1.0625rem",
      "webLineHeight": 1.4,
      "maxSize": 17,
      "heading": false
    },
    "body": {
      "size": 16,
      "lineHeight": 24,
      "web": "1rem",
      "webLineHeight": 1.5,
      "maxSize": 16,
      "heading": false
    },
    "small": {
      "size": 14,
      "lineHeight": 20,
      "web": "0.875rem",
      "webLineHeight": 1.43,
      "maxSize": 14,
      "heading": false
    },
    "label": {
      "size": 13,
      "lineHeight": 18,
      "web": "0.8125rem",
      "webLineHeight": 1.38,
      "maxSize": 13,
      "heading": false,
      "weight": 600
    }
  },
  "fontFamily": {
    "heading": "'Anek Latin', 'Anek Telugu', sans-serif",
    "body": "'Instrument Sans', 'Anek Telugu', system-ui, sans-serif"
  },
  "mobileFonts": {
    "body": {
      "regular": "InstrumentSans-Regular",
      "medium": "InstrumentSans-Medium",
      "semibold": "InstrumentSans-SemiBold",
      "bold": "InstrumentSans-Bold"
    },
    "telugu": {
      "regular": "AnekTelugu-Regular",
      "medium": "AnekTelugu-Medium",
      "semibold": "AnekTelugu-SemiBold",
      "bold": "AnekTelugu-SemiBold"
    },
    "heading": {
      "106": "AnekLatin-SemiBold106",
      "108": "AnekLatin-SemiBold108",
      "112": "AnekLatin-SemiBold112"
    }
  },
  "headingTracking": -0.01,
  "lineHeight": {
    "telugu": 1.6
  },
  "layout": {
    "gutterMobile": 20,
    "grid": 8
  },
  "maxFontScale": 1.3,
  "minFontSize": 13,
  "touchTarget": 44
} as const;

export type Tokens = typeof tokens;
export type TextRole = keyof Tokens["type"];
