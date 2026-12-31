import { formatDate, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { addDays, istToday, monthGrid, monthStart, monthTitle, weekdayNames } from "@/date-core";
import { FieldBox } from "@/Field";
import { Icon } from "@/Icon";
import { useLocale } from "@/locale";
import { useScreenStyles } from "@/screen";
import { Sheet } from "@/Sheet";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
import { Chip, Txt } from "@/ui";

/** "Wed, 30 Dec" for an ISO day (the chosen date everywhere in the pickers). */
const dayText = (locale: Locale, iso: string) =>
  formatDate(locale, new Date(`${iso}T12:00:00+05:30`));

/**
 * A date field that opens a calendar sheet (same as the web's calendar popover): quick picks (This week, Next
 * week, This month for a move-in) above a month grid, Monday first. The chosen day reads "Wed, 30 Dec". Days
 * before `min` are muted and can't be chosen. No extra dependency: plain React Native.
 */
export function DatePicker({
  label,
  value,
  onChange,
  min,
  quick,
  testID,
}: {
  label: string;
  /** ISO "YYYY-MM-DD". */
  value: string;
  onChange: (iso: string) => void;
  min?: string;
  /** Quick choices: a label and either days from today or an ISO day. */
  quick: readonly (readonly [MessageKey, number | string])[];
  testID?: string;
}) {
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const m = useMetrics();
  return (
    <>
      <FieldBox
        label={label}
        value={dayText(locale, value)}
        onPress={() => setOpen(true)}
        trailing={<Icon name="chevron-down" size={m.tx(18)} tint={color["ink-muted"]} />}
        testID={testID ? `${testID}-pick` : undefined}
      />
      <Sheet open={open} onClose={() => setOpen(false)} title={label}>
        <Calendar
          value={value}
          min={min}
          quick={quick}
          testID={testID}
          onChange={(d) => {
            onChange(d);
            setOpen(false);
          }}
        />
      </Sheet>
    </>
  );
}

/** The calendar itself (quick picks + month grid), usable inside any sheet. */
export function Calendar({
  value,
  onChange,
  min,
  quick,
  testID,
}: {
  value: string;
  onChange: (iso: string) => void;
  min?: string;
  quick: readonly (readonly [MessageKey, number | string])[];
  testID?: string;
}) {
  const { tr, locale } = useLocale();
  const s = useScreenStyles();
  const styles = useStyles();
  const m = useMetrics();
  const today = istToday();
  const [month, setMonth] = useState(monthStart(value || today));
  const canBack = !min || monthStart(month, -1) >= monthStart(min);
  return (
    <View style={{ gap: m.sm }} testID={testID ? `${testID}-calendar` : undefined}>
      <View style={s.rowWrap}>
        {quick.map(([key, days]) => {
          const day = typeof days === "string" ? days : addDays(today, days);
          return (
            <Chip
              key={key}
              label={tr(key)}
              selected={value === day}
              onPress={() => onChange(day)}
              testID={testID ? `${testID}-quick-${key}` : undefined}
            />
          );
        })}
      </View>
      <View style={styles.calendar}>
        <View style={styles.head}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("date.prevMonth")}
            disabled={!canBack}
            onPress={() => setMonth(monthStart(month, -1))}
            style={[styles.nav, !canBack && { opacity: 0.4 }]}
          >
            <View style={{ transform: [{ rotate: "180deg" }] }}>
              <Icon name="chevron-right" size={m.tx(22)} tint={color.ink} />
            </View>
          </Pressable>
          <Txt weight="semibold" style={{ flex: 1, textAlign: "center" }}>
            {monthTitle(locale, month)}
          </Txt>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("date.nextMonth")}
            onPress={() => setMonth(monthStart(month, 1))}
            style={styles.nav}
            testID={testID ? `${testID}-next-month` : undefined}
          >
            <Icon name="chevron-right" size={m.tx(22)} tint={color.ink} />
          </Pressable>
        </View>
        <View style={styles.week}>
          {weekdayNames(locale).map((w) => (
            // A seventh of the width: at the largest font Telugu "మంగళ" broke mid-word (v8 on phones), and on the
            // Samsung S21 (360 dp wide) even unscaled (v9): one line, shrunk to fit down to 13px. The day numbers
            // below still scale.
            <Txt
              key={w}
              size="label"
              tone="muted"
              style={styles.weekday}
              maxFontScale={1}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={tokens.minFontSize / tokens.type.label.size}
            >
              {w}
            </Txt>
          ))}
        </View>
        {monthGrid(month).map((week, i) => (
          <View key={i} style={styles.week}>
            {week.map((day, j) => {
              if (!day) return <View key={j} style={styles.day} />;
              const off = !!min && day < min;
              const on = day === value;
              return (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityLabel={dayText(locale, day)}
                  accessibilityState={{ selected: on, disabled: off }}
                  disabled={off}
                  onPress={() => onChange(day)}
                  testID={testID ? `${testID}-day-${day}` : undefined}
                  style={[styles.day, day === today && !on && styles.today, on && styles.on]}
                >
                  <Txt
                    size="small"
                    weight={on ? "semibold" : "regular"}
                    tone={on ? "onPrimary" : off ? "muted" : "ink"}
                    style={off ? { opacity: 0.45 } : undefined}
                  >
                    {String(Number(day.slice(8)))}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

const useStyles = makeStyles((m) => ({
  calendar: {
    gap: m.xs,
    padding: m.sm,
    borderRadius: tokens.radius.card,
    backgroundColor: color["surface-subtle"],
  },
  head: { flexDirection: "row", alignItems: "center", gap: m.xs },
  nav: {
    minWidth: tokens.touchTarget,
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  week: { flexDirection: "row", gap: m.sp(2) },
  weekday: { flex: 1, textAlign: "center" },
  day: {
    flex: 1,
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.chip,
  },
  today: { borderWidth: 2, borderColor: color.ink },
  on: { backgroundColor: color.ink },
}));
