// Shared ESLint flat config for the Next.js apps (web, admin).
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier";

/**
 * Numeric dates are DD/MM/YYYY everywhere (follow-up 9, 2026-12-06). A native date input follows the browser's
 * language (12/01/2026 in US order), so every date the user types goes through the shared DateField.
 */
const noNativeDateInput = {
  rules: {
    "no-restricted-syntax": [
      "error",
      {
        selector: "JSXAttribute[name.name='type'][value.value=/^(date|datetime-local|month)$/]",
        message:
          "Use <DateField> (src/components/DateField.tsx): dates are typed as DD/MM/YYYY, not in the browser's format.",
      },
    ],
  },
};

export default [
  { ignores: [".next/**", "next-env.d.ts"] },
  ...nextVitals,
  ...nextTs,
  noNativeDateInput,
  prettier,
];
