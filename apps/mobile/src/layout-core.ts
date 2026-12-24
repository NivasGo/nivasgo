import type { Locale } from "@nivasgo/i18n";
import { tokens } from "@nivasgo/ui-tokens";
import { scaleAt } from "./type-core";

/**
 * Sizes that follow the screen (pure, so they are unit-tested): a card's photo from the room the window leaves,
 * page padding from the width, and how many lines a text needs. Screens call these with useWindowDimensions();
 * no screen carries a fixed pixel width or height.
 */

/** A phone narrower than this (dp) is "narrow": smaller headings, tighter rows. */
export const NARROW_WIDTH = 380;
/**
 * A window shorter than this (dp) is "short" (e.g. 360x640): the search heading and its summary share a line,
 * and a result card puts the price and beds right under the name and runs its facts together as one wrapping
 * line, so the whole first card shows on the first screen. Nothing is left out.
 */
export const SHORT_HEIGHT = 720;
/** Photo height as a share of the window height, and its limits as a share of the card width. */
const COVER_OF_HEIGHT = 0.17;
/** On a short window the photo gives up more of its height to the card's text. */
const COVER_OF_SHORT_HEIGHT = 0.13;
const COVER_MIN = 0.26;
const COVER_MAX = 0.75; // 4:3
/** Page padding as a share of the width, kept between these limits (dp). */
const PAD_OF_WIDTH = 0.042;
const PAD_MIN = 12;
const PAD_MAX = 24;
/** A line may shrink to this share of its size (adjustsFontSizeToFit) before it wraps instead. */
export const SHRINK_TO = 0.85;
/** Average glyph width as a share of the font size, per script. */
const GLYPH = { en: 0.5, te: 0.68, hi: 0.6 } as const;

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

/** Page padding for a window width. */
export const pagePadding = (width: number): number =>
  Math.round(clamp(width * PAD_OF_WIDTH, PAD_MIN, PAD_MAX));

/**
 * A card photo's height: 4:3 where the window is tall, lower where it is short, so a whole card (photo, name,
 * price, key facts) fits on a small phone's first screen.
 */
export function coverHeight(cardWidth: number, windowHeight: number): number {
  const share = windowHeight < SHORT_HEIGHT ? COVER_OF_SHORT_HEIGHT : COVER_OF_HEIGHT;
  return Math.round(clamp(windowHeight * share, cardWidth * COVER_MIN, cardWidth * COVER_MAX));
}

/** Whether `text` fits on one line `width` wide at `fontSize`, allowing it to shrink to SHRINK_TO. */
export function fitsOneLine(
  text: string,
  locale: Locale,
  fontSize: number,
  width: number,
): boolean {
  return text.length * GLYPH[locale] * fontSize * SHRINK_TO <= width;
}

/**
 * Lines to give a text: 1 when it fits one line (then it shrinks a little if it must, never wraps), else up to
 * `max`, so on a very narrow screen it wraps cleanly and nothing is dropped.
 */
export function linesFor(
  text: string,
  locale: Locale,
  fontSize: number,
  width: number,
  max = 3,
): number {
  return fitsOneLine(text, locale, fontSize, width) ? 1 : max;
}

/**
 * A line of short phrases ("Hyderabad", "22 places", "73 beds available") that wraps only between phrases: the
 * spaces inside a phrase are no-break spaces and each separator dot sticks to the phrase before it, so a word like
 * "available" never ends up alone on a line.
 */
export function joinPhrases(phrases: string[]): string {
  return phrases
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.replace(/ +/g, "\u00a0"))
    .join("\u00a0\u00b7 ");
}

/** Which edges of a sideways-scrolling row have more content past them (to show a fade hint there). */
export function fadeEdges(
  scrollX: number,
  contentWidth: number,
  viewWidth: number,
): { start: boolean; end: boolean } {
  const slack = 2; // a couple of dp of rounding
  return {
    start: scrollX > slack,
    end: contentWidth - viewWidth - scrollX > slack,
  };
}

/** A key-facts cell is at least this wide (dp at the normal font size): its heading and lines wrap cleanly in it. */
const FACT_CELL = 160;

/** Columns for the listing's key-facts box: as many cells as fit (1 to 3), fewer as the phone's font grows. */
export function factColumns(width: number, fontScale = 1): number {
  return clamp(Math.floor(width / (FACT_CELL * Math.max(fontScale, 1))), 1, 3);
}

/**
 * Spacing steps (xs to xl) and control heights (field, chip, button) in dp for a window width: each is a [min, max]
 * pair in tokens.json that follows the screen like the type does (and like the web's clamp() values). Components take
 * their paddings, gaps and minimum heights from here, never a fixed number.
 */
export type Metrics = {
  [K in keyof typeof tokens.space | keyof typeof tokens.control]: number;
};
export function metricsAt(width: number): Metrics {
  const out: Record<string, number> = {};
  for (const [k, [min, max]] of Object.entries(tokens.space))
    out[k] = Math.round(scaleAt(min, max, width));
  for (const [k, [min, max]] of Object.entries(tokens.control))
    out[k] = Math.round(scaleAt(min, max, width));
  return out as Metrics;
}
