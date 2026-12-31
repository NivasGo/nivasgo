import { useState } from "react";
import { View } from "react-native";
import { Field } from "@/auth-fields";
import { useLocale } from "@/locale";
import {
  budgetIndex,
  budgetLabel,
  BUDGETS,
  customDraft,
  isAnyBudget,
  parseCustomBudget,
  rupeeDigits,
  type Budget,
} from "@/search-core";
import { RangeChips, Sheet } from "@/Sheet";
import { color, makeStyles } from "@/theme";
import { Button, Txt } from "@/ui";

/**
 * The Budget picker (docs/design/README.md "Pickers"), the same as the web's: range chips ("Any budget" first) and
 * an optional custom Min ₹ – Max ₹ with Apply. A chip or Apply picks at once; the caller closes the sheet.
 */
export function BudgetSheet({
  open,
  onClose,
  title,
  value,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  value: Budget;
  onPick: (b: Budget) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title} testID="budget-sheet">
      {/* Remounted on each opening, so the fields start from the value in use. */}
      <Choices key={open ? "open" : "closed"} value={value} onPick={onPick} />
    </Sheet>
  );
}

function Choices({ value, onPick }: { value: Budget; onPick: (b: Budget) => void }) {
  const { locale, tr } = useLocale();
  const s = useS();
  const chips: Budget[] = [{}, ...BUDGETS];
  const [draft, setDraft] = useState(() => customDraft(value));
  const { budget, invalid, canApply } = parseCustomBudget(draft.min, draft.max);
  const typing = draft.min !== "" || draft.max !== "";
  const apply = () => {
    if (canApply) onPick(budget);
  };
  const field = (end: "min" | "max") => (
    <View style={s.half}>
      <Field
        label={end === "min" ? "filters.rentMinShort" : "filters.rentMaxShort"}
        value={draft[end]}
        onChangeText={(v) => setDraft((d) => ({ ...d, [end]: rupeeDigits(v) }))}
        keyboardType="number-pad"
        returnKeyType="done"
        onSubmitEditing={apply}
        testID={`budget-${end}`}
      />
    </View>
  );
  return (
    <>
      <RangeChips
        testIDPrefix="budget"
        options={chips.map((b) => ({ label: budgetLabel(locale, b) }))}
        selected={
          // Typing a custom range takes the tint off the chips: Apply picks the range, not the chip.
          typing
            ? -1
            : isAnyBudget(value)
              ? 0
              : budgetIndex(value) < 0
                ? -1
                : budgetIndex(value) + 1
        }
        onChange={(i) => onPick(chips[i]!)}
      />
      <View style={s.custom}>
        <Txt size="small" weight="semibold" tone="muted">
          {tr("budget.custom")}
        </Txt>
        <View style={s.row}>
          {field("min")}
          {field("max")}
        </View>
        {invalid && (
          <Txt size="small" tone="danger" accessibilityRole="alert">
            {tr("filters.rentInvalid")}
          </Txt>
        )}
        <Button
          label={tr("budget.apply")}
          onPress={apply}
          disabled={!canApply}
          testID="budget-apply"
        />
      </View>
    </>
  );
}

const useS = makeStyles((m) => ({
  custom: { gap: m.sm, borderTopWidth: 1, borderTopColor: color.line, paddingTop: m.md },
  // Side by side; at the largest text sizes the fields go one under the other rather than being squeezed.
  row: { flexDirection: "row", flexWrap: "wrap", gap: m.sm },
  half: { flexGrow: 1, flexBasis: m.tx(130) },
}));
