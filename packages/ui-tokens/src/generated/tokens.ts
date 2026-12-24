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
    "search": 20,
    "field": 14,
    "bar": 999
  },
  "type": {
    "display": {
      "size": 30,
      "lineHeight": 33,
      "web": "min(clamp(1.875rem, 1.5rem + 1.6667vw, 3rem), 6.8vh)",
      "webLineHeight": 1.1,
      "maxSize": 48,
      "heading": true,
      "weight": 700
    },
    "band": {
      "size": 30,
      "lineHeight": 33,
      "web": "clamp(1.875rem, 1.625rem + 1.1111vw, 2.625rem)",
      "webLineHeight": 1.1,
      "maxSize": 42,
      "heading": true,
      "weight": 700
    },
    "h1": {
      "size": 24,
      "lineHeight": 29,
      "web": "clamp(1.5rem, 1.3333rem + 0.7407vw, 2rem)",
      "webLineHeight": 1.2,
      "maxSize": 32,
      "heading": true
    },
    "h2": {
      "size": 20,
      "lineHeight": 25,
      "web": "clamp(1.25rem, 1.125rem + 0.5556vw, 1.625rem)",
      "webLineHeight": 1.25,
      "maxSize": 26,
      "heading": true
    },
    "h3": {
      "size": 18,
      "lineHeight": 23,
      "web": "clamp(1.125rem, 1.0625rem + 0.2778vw, 1.3125rem)",
      "webLineHeight": 1.3,
      "maxSize": 21,
      "heading": true
    },
    "lead": {
      "size": 17,
      "lineHeight": 26,
      "web": "clamp(1.0625rem, 1.0208rem + 0.1852vw, 1.1875rem)",
      "webLineHeight": 1.55,
      "maxSize": 19,
      "heading": false
    },
    "value": {
      "size": 17,
      "lineHeight": 24,
      "web": "clamp(1.0625rem, 1.0417rem + 0.0926vw, 1.125rem)",
      "webLineHeight": 1.4,
      "maxSize": 18,
      "heading": false
    },
    "body": {
      "size": 17,
      "lineHeight": 26,
      "web": "clamp(1.0625rem, 1.0521rem + 0.0463vw, 1.0938rem)",
      "webLineHeight": 1.5,
      "maxSize": 17.5,
      "heading": false
    },
    "small": {
      "size": 15,
      "lineHeight": 22,
      "web": "clamp(0.9375rem, 0.9271rem + 0.0463vw, 0.9688rem)",
      "webLineHeight": 1.47,
      "maxSize": 15.5,
      "heading": false
    },
    "label": {
      "size": 14,
      "lineHeight": 19,
      "web": "clamp(0.875rem, 0.8646rem + 0.0463vw, 0.9063rem)",
      "webLineHeight": 1.36,
      "maxSize": 14.5,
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
    "minFactor": 0.9,
    "maxWidth": 1440
  },
  "space": {
    "xs": [
      4,
      6
    ],
    "sm": [
      8,
      10
    ],
    "md": [
      12,
      16
    ],
    "lg": [
      16,
      24
    ],
    "xl": [
      24,
      40
    ]
  },
  "control": {
    "field": [
      52,
      56
    ],
    "chip": [
      34,
      36
    ],
    "button": [
      52,
      56
    ]
  },
  "minFontSize": 13,
  "touchTarget": 44
} as const;

export type Tokens = typeof tokens;
export type TextRole = keyof Tokens["type"];
