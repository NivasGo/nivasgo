import {
  bookingCandidateBeds,
  ownerAcceptBooking,
  ownerUndoAcceptBooking,
  type CandidateBed,
} from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, formatPaise, type MessageKey } from "@nivasgo/i18n";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { roomTypeText } from "@/listing-text";
import { useLocale } from "@/locale";
import { Sheet } from "@/Sheet";
import { useSession } from "@/session";
import { color, tokens } from "@/theme";
import { UNDO_MS, useToast } from "@/Toast";
import { Button, Txt } from "@/ui";

/** What the sheet shows about a request to book (from Today's item or a Requests card). */
export type AcceptRequest = {
  id: string;
  firstName: string;
  occupation?: string | null;
  sharing?: number | null;
  ac?: boolean | null;
  attachedBath?: boolean | null;
  rentPaise?: number | null;
  moveInDate?: string | null;
  bookingAmountPaise?: number | null;
};

/** "102 C": a bed as owners see it elsewhere. */
export const bedName = (b: { room_label: string; bed_label: string }) =>
  `${b.room_label} ${b.bed_label}`;

/**
 * Accept a request to book (Srini, owner walk fixes 2026-12-07, item 1), as on the web: Accept opens a sheet with
 * who, room type and rent, move-in and a bed picker with the suggested bed chosen, then "Accept & hold 102 C". After
 * accepting, a toast says which bed is held for whom and what they were asked to pay, with Undo for 10 seconds.
 */
export function AcceptButton({
  request,
  holdHours,
  onChanged,
  disabled,
  openOnMount = false,
}: {
  request: AcceptRequest;
  holdHours: number;
  onChanged: () => void;
  disabled?: boolean;
  /** Opened from Accept in the owner's WhatsApp/email: show the sheet at once (it still needs Accept & hold). */
  openOnMount?: boolean;
}) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [beds, setBeds] = useState<CandidateBed[] | null>(null);
  const [bed, setBed] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = beds?.find((b) => b.bed_id === bed);
  const amount =
    request.bookingAmountPaise != null ? formatPaise(request.bookingAmountPaise) : null;
  const code = (r: { error?: unknown } | null | undefined) =>
    (r?.error as { code?: string } | undefined)?.code ?? "network_error";

  const openSheet = () => {
    setBeds(null);
    setError(null);
    setOpen(true);
    withAuth((client) => bookingCandidateBeds({ client, path: { booking_id: request.id } })).then(
      (r) => {
        const list = r?.data ?? [];
        setBeds(list);
        setBed((list.find((x) => x.suggested) ?? list[0])?.bed_id);
      },
    );
  };

  const opened = useRef(false);
  useEffect(() => {
    if (!openOnMount || opened.current) return;
    opened.current = true;
    openSheet();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival from the message
  }, [openOnMount]);

  const undo = async () => {
    const r = await withAuth((client) =>
      ownerUndoAcceptBooking({ client, path: { booking_id: request.id } }),
    );
    toast({
      text: r?.data
        ? tr("accept.undone", { name: request.firstName })
        : errorMessage(locale, code(r)),
    });
    onChanged();
  };

  const accept = async () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    const r = await withAuth((client) =>
      ownerAcceptBooking({
        client,
        path: { booking_id: request.id },
        body: { bed_id: chosen.bed_id },
      }),
    );
    setBusy(false);
    if (!r?.data) {
      setError(errorMessage(locale, code(r)));
      return;
    }
    setOpen(false);
    toast({
      text: tr("accept.done", {
        bed: bedName(chosen),
        name: request.firstName,
        hours: holdHours,
        amount: amount ?? "",
      }),
      action: { label: tr("accept.undo"), run: undo },
      ms: UNDO_MS,
    });
    onChanged();
  };

  const room =
    request.sharing != null
      ? [
          roomTypeText(locale, {
            sharing: request.sharing,
            ac: !!request.ac,
            attached_bath: !!request.attachedBath,
          }),
          request.rentPaise != null
            ? tr("accept.rent", { rent: formatPaise(request.rentPaise) })
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  const rows: [MessageKey, string][] = [
    ["accept.who", [request.firstName, request.occupation].filter(Boolean).join(" · ")],
    ["accept.room", room],
    ["moveIn", request.moveInDate ? formatDayMonth(locale, request.moveInDate) : ""],
  ];

  return (
    <>
      <Button
        label={tr("nyn.accept")}
        disabled={disabled}
        onPress={openSheet}
        testID="request-accept"
      />
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={tr("accept.title")}
        testID="accept-sheet"
        footer={
          <View style={{ gap: 8 }}>
            {error && <Txt tone="danger">{error}</Txt>}
            <Button
              label={tr("owner.acceptHold", { bed: chosen ? bedName(chosen) : "" }).trim()}
              disabled={!chosen || busy}
              onPress={accept}
              testID="accept-confirm"
            />
          </View>
        }
      >
        <View style={{ gap: 6 }}>
          {rows
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <View key={k} style={{ flexDirection: "row", gap: 12 }}>
                <Txt tone="muted" style={{ minWidth: 96 }}>
                  {tr(k)}
                </Txt>
                <Txt weight={k === "accept.who" ? "semibold" : "regular"} style={{ flex: 1 }}>
                  {v}
                </Txt>
              </View>
            ))}
        </View>
        <Txt weight="semibold">{tr("owner.holdWhich")}</Txt>
        {beds === null ? (
          <Txt tone="muted">{tr("loading")}</Txt>
        ) : beds.length === 0 ? (
          <Txt tone="muted">{tr("owner.noBeds")}</Txt>
        ) : (
          <View style={s.beds}>
            {beds.map((b) => {
              const on = b.bed_id === bed;
              return (
                <Pressable
                  key={b.bed_id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  onPress={() => setBed(b.bed_id)}
                  style={[s.bed, on && s.bedOn]}
                  testID={`accept-bed-${bedName(b)}`}
                >
                  <Txt weight="semibold" tone={on ? "onPrimary" : "ink"}>
                    {bedName(b)}
                  </Txt>
                  {b.suggested && (
                    <Txt size="small" tone={on ? "onPrimary" : "muted"}>
                      · {tr("accept.suggested")}
                    </Txt>
                  )}
                </Pressable>
              );
            })}
          </View>
        )}
        {amount && (
          <Txt size="small" style={s.info}>
            {tr("owner.holdInfo", { hours: holdHours, name: request.firstName, amount })}
          </Txt>
        )}
      </Sheet>
    </>
  );
}

const s = StyleSheet.create({
  beds: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  bed: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: tokens.radius.chip,
    backgroundColor: color["surface-subtle"],
  },
  bedOn: { backgroundColor: color.ink },
  info: {
    padding: 12,
    borderRadius: tokens.radius.card,
    backgroundColor: color["surface-subtle"],
  },
});
