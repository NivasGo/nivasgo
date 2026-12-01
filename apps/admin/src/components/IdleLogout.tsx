"use client";

import { useEffect } from "react";
import { logoutAction } from "@/app/login/actions";

const IDLE_MS = 30 * 60 * 1000;

/** Client-side mirror of the server's 30-minute idle timeout: logs out without waiting for a request. */
export function IdleLogout() {
  useEffect(() => {
    let timer = setTimeout(() => void logoutAction(), IDLE_MS);
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void logoutAction(), IDLE_MS);
    };
    const events = ["pointerdown", "keydown", "scroll", "visibilitychange"] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, []);
  return null;
}
