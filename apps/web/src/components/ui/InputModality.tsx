"use client";

import { useEffect } from "react";

/**
 * Marks <html data-modality="pointer|keyboard"> by the last way the person moved focus, so a click into a text field
 * shows no focus ring (browsers always mark text fields :focus-visible) while Tab still does. See field-box/field-seg
 * in packages/ui-tokens.
 */
export function InputModality() {
  useEffect(() => {
    const root = document.documentElement;
    const pointer = () => {
      root.dataset.modality = "pointer";
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Tab") root.dataset.modality = "keyboard";
    };
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  return null;
}
