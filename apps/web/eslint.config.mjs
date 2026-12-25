import base from "@nivasgo/config/eslint/next";

// The web app uses our own pickers (docs/design/README.md "Pickers"): no native <select> or date input. apps/admin
// keeps the shared config. (This rule replaces the shared one, so it repeats the date-input selector.)
const config = [
  ...base,
  {
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='type'][value.value=/^(date|datetime-local|month)$/]",
          message: "Use <DateField> (src/components/DateField.tsx), our calendar.",
        },
        {
          selector: "JSXOpeningElement[name.name='select']",
          message: "Use <Select> (src/components/ui/Select.tsx), not the browser's select.",
        },
      ],
    },
  },
];

export default config;
