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
    "accent-hover": "#962F1B",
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
      "size": 33,
      "lineHeight": 36,
      "web": "min(clamp(2.25rem, 1.15rem + 2.75vw, 4rem), 6.8vh)",
      "webLineHeight": 1.05,
      "maxSize": 64,
      "heading": true,
      "weight": 700
    },
    "band": {
      "size": 33,
      "lineHeight": 38,
      "web": "clamp(2.375rem, 1.7rem + 1.7vw, 3.125rem)",
      "webLineHeight": 1.08,
      "maxSize": 50,
      "heading": true,
      "weight": 700
    },
    "h1": {
      "size": 30,
      "lineHeight": 34,
      "web": "clamp(1.875rem, 1.275rem + 1.7vw, 2.875rem)",
      "webLineHeight": 1.15,
      "maxSize": 46,
      "heading": true
    },
    "h2": {
      "size": 25,
      "lineHeight": 31,
      "web": "clamp(1.5625rem, 1.15rem + 1.3vw, 2.25rem)",
      "webLineHeight": 1.2,
      "maxSize": 36,
      "heading": true
    },
    "h3": {
      "size": 19,
      "lineHeight": 25,
      "web": "clamp(1.1875rem, 1.05rem + 0.45vw, 1.4375rem)",
      "webLineHeight": 1.3,
      "maxSize": 23,
      "heading": true
    },
    "lead": {
      "size": 17,
      "lineHeight": 26,
      "web": "clamp(1.0625rem, 1rem + 0.3vw, 1.1875rem)",
      "webLineHeight": 1.55,
      "maxSize": 19,
      "heading": false
    },
    "value": {
      "size": 18,
      "lineHeight": 25,
      "web": "1.125rem",
      "webLineHeight": 1.4,
      "maxSize": 18,
      "heading": false
    },
    "body": {
      "size": 17,
      "lineHeight": 26,
      "web": "1.0625rem",
      "webLineHeight": 1.5,
      "maxSize": 17,
      "heading": false
    },
    "small": {
      "size": 15,
      "lineHeight": 22,
      "web": "0.9375rem",
      "webLineHeight": 1.47,
      "maxSize": 15,
      "heading": false
    },
    "label": {
      "size": 14,
      "lineHeight": 19,
      "web": "0.875rem",
      "webLineHeight": 1.36,
      "maxSize": 14,
      "heading": false,
      "weight": 600
    }
  },
  "fontFamily": {
    "heading": "'Baloo 2', 'Baloo Tammudu 2', 'Noto Sans Devanagari', system-ui, sans-serif",
    "body": "'Hind', 'Hind Guntur', 'Noto Sans Devanagari', system-ui, sans-serif"
  },
  "mobileFonts": {
    "body": {
      "regular": "Hind-Regular",
      "medium": "Hind-Medium",
      "semibold": "Hind-SemiBold",
      "bold": "Hind-Bold"
    },
    "telugu": {
      "regular": "HindGuntur-Regular",
      "medium": "HindGuntur-Medium",
      "semibold": "HindGuntur-SemiBold",
      "bold": "HindGuntur-Bold"
    },
    "hindi": {
      "regular": "NotoSansDevanagari-Regular",
      "medium": "NotoSansDevanagari-Medium",
      "semibold": "NotoSansDevanagari-SemiBold",
      "bold": "NotoSansDevanagari-Bold"
    },
    "heading": {
      "semibold": "Baloo2-SemiBold",
      "bold": "Baloo2-Bold"
    },
    "teluguHeading": {
      "semibold": "HindGuntur-SemiBold",
      "bold": "HindGuntur-Bold"
    }
  },
  "headingWeight": 600,
  "headingTracking": -0.01,
  "lineHeight": {
    "telugu": 1.6,
    "hindi": 1.6
  },
  "layout": {
    "gutterMobile": 20,
    "grid": 8
  },
  "maxFontScale": 1.3,
  "appScale": {
    "refWidth": 360,
    "minFactor": 0.9
  },
  "minFontSize": 13,
  "touchTarget": 44
} as const;

export type Tokens = typeof tokens;
export type TextRole = keyof Tokens["type"];
