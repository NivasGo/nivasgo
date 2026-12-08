"use client";

import { useEffect } from "react";

/**
 * A page that switched the console to another property (a request opened from a message) keeps that choice for the
 * next pages, the same cookie the header switcher writes (a property id, not a secret).
 */
export function RememberProperty({ id }: { id: string }) {
  useEffect(() => {
    document.cookie = `nivasgo-owner-p=${id}; path=/; max-age=31536000; samesite=lax`;
  }, [id]);
  return null;
}
