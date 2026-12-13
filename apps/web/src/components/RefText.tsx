import type { ReactNode } from "react";

/** A readable reference (BK-, PY-, RF-, MI-, VS-; ADR 0027). */
const REF = /([A-Z]{2}-[A-Z0-9]{6,})/;

/**
 * Keeps readable references in one piece: a line never breaks inside "BK-QCPWDN" (browsers break after a
 * hyphen). Text around them wraps as usual; anything that isn't a string is returned as it is.
 */
export function keepRefs(text: ReactNode): ReactNode {
  if (typeof text !== "string" || !REF.test(text)) return text;
  return text.split(REF).map((part, i) =>
    i % 2 ? (
      <span key={i} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
