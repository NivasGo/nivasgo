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
    "on-ink-border": "rgba(255, 255, 255, 0.35)"
  },
  "radius": {
    "control": 12,
    "card": 12,
    "photo": 18,
    "panel": 24,
    "hero": 28,
    "chip": 999
  },
  "type": {
    "display": {
      "size": 40,
      "lineHeight": 44,
      "desktopSize": 64,
      "desktopLineHeight": 66,
      "heading": true,
      "stretch": 112
    },
    "h1": {
      "size": 30,
      "lineHeight": 36,
      "desktopSize": 44,
      "desktopLineHeight": 50,
      "heading": true,
      "stretch": 108
    },
    "h2": {
      "size": 26,
      "lineHeight": 32,
      "desktopSize": 34,
      "desktopLineHeight": 40,
      "heading": true,
      "stretch": 108
    },
    "h3": {
      "size": 20,
      "lineHeight": 26,
      "desktopSize": 22,
      "desktopLineHeight": 28,
      "heading": true,
      "stretch": 106
    },
    "lead": {
      "size": 17,
      "lineHeight": 26,
      "desktopSize": 18,
      "desktopLineHeight": 28,
      "heading": false
    },
    "body": {
      "size": 16,
      "lineHeight": 24,
      "desktopSize": 16,
      "desktopLineHeight": 24,
      "heading": false
    },
    "small": {
      "size": 14,
      "lineHeight": 20,
      "desktopSize": 14,
      "desktopLineHeight": 20,
      "heading": false
    },
    "label": {
      "size": 13,
      "lineHeight": 18,
      "desktopSize": 13,
      "desktopLineHeight": 18,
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
    "container": 1280,
    "gutter": 56,
    "gutterMobile": 20,
    "grid": 8
  },
  "minFontSize": 13,
  "touchTarget": 44
} as const;

export type Tokens = typeof tokens;
export type TextRole = keyof Tokens["type"];
