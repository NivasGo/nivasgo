import {
  createResidentInvite,
  getResidentInvite,
  problemCode,
  revokeResidentInvite,
  unlinkResident,
  type InviteCreated,
  type ResidentInvite as InviteState,
} from "@nivasgo/api-client";
import { errorMessage, formatDate, t, whatsAppShareUrl, type Locale } from "@nivasgo/i18n";
import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { useLocale } from "@/locale";
import { Note, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Sheet } from "@/Sheet";
import { color, useMetrics } from "@/theme";
import { Button, Chip, Txt } from "@/ui";

/**
 * "Invite to app" on the resident screen (docs/adr/0036 §7): the state of the resident's invite, and a sheet
 * with the one-time link (QR, copy, WhatsApp). The link is shown once: it lives only in this component's state
 * while the sheet is open, and is never stored or logged.
 */
export function ResidentInvite({
  stayId,
  firstName,
  property,
  consentPending = false,
}: {
  stayId: string;
  firstName: string;
  property: string;
  /** Consent not given yet: the invite asks for it, so it can be sent even to a resident already on the app. */
  consentPending?: boolean;
}) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const s = useScreenStyles();
  const m = useMetrics();
  const [state, setState] = useState<InviteState | null>(null);
  const [link, setLink] = useState<InviteCreated | null>(null);
  const [lang, setLang] = useState<Locale>(locale);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const r = await withAuth((client) => getResidentInvite({ client, path: { stay_id: stayId } }));
    if (r?.data) setState(r.data);
  }, [stayId, withAuth]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const fail = (r: { error?: unknown } | null) =>
    setMsg(errorMessage(locale, r ? problemCode(r.error) : "network_error"));

  const make = async () => {
    setBusy(true);
    setMsg(null);
    const r = await withAuth((client) =>
      createResidentInvite({ client, path: { stay_id: stayId } }),
    );
    setBusy(false);
    if (!r?.data) {
      fail(r);
      return void refresh();
    }
    setCopied(false);
    setLang(locale);
    setLink(r.data);
    void refresh();
  };

  const revoke = async () => {
    setBusy(true);
    const r = await withAuth((client) =>
      revokeResidentInvite({ client, path: { stay_id: stayId } }),
    );
    setBusy(false);
    if (r?.error) return fail(r);
    setLink(null);
    setMsg(tr("invite.revoked"));
    void refresh();
  };

  // The wrong account accepted the invite: drop the link so a new invite can go out (ADR 0036 §8).
  const unlink = async () => {
    setBusy(true);
    setMsg(null);
    const r = await withAuth((client) => unlinkResident({ client, path: { stay_id: stayId } }));
    setBusy(false);
    if (!r?.data) return fail(r);
    setState(r.data);
    setMsg(tr("invite.unlinked"));
  };

  const unlinkButton = state?.linked ? (
    <>
      <Button
        label={tr("invite.unlink")}
        onPress={() => void unlink()}
        kind="secondary"
        disabled={busy}
        testID="resident-unlink"
      />
      <Txt size="small" tone="secondary">
        {tr("invite.unlinkHelp")}
      </Txt>
    </>
  ) : null;

  const close = () => {
    setLink(null);
    void refresh();
  };

  if (!state || (state.on_app && !consentPending)) {
    return state?.on_app ? (
      <View style={s.panel}>
        <Txt weight="semibold">{tr("invite.onApp")}</Txt>
        {msg && <Note>{msg}</Note>}
        {unlinkButton}
      </View>
    ) : null;
  }

  const inv = state.invite;
  const expired = inv?.status === "expired";
  const status = inv
    ? expired
      ? tr("invite.expired")
      : tr("invite.invited", { date: formatDate(locale, new Date(inv.expires_at)) })
    : null;
  const date = link ? formatDate(lang, new Date(link.expires_at)) : "";

  return (
    <View style={s.panel}>
      <Txt weight="semibold">{tr("invite.action")}</Txt>
      {status && <Txt tone={expired ? "warn" : "secondary"}>{status}</Txt>}
      {msg && <Note>{msg}</Note>}
      <Button
        label={expired ? tr("invite.newLink") : tr("invite.action")}
        onPress={() => void make()}
        kind="secondary"
        disabled={busy}
        testID="invite-make"
      />
      <Sheet
        open={!!link}
        onClose={close}
        title={tr("invite.title", { name: firstName })}
        footer={<Button label={tr("invite.done")} onPress={close} />}
      >
        {link && (
          <>
            <Txt>{tr("invite.help.resident")}</Txt>
            <View
              accessible
              accessibilityLabel={tr("invite.qrAlt")}
              style={{ alignItems: "center", padding: m.md, backgroundColor: color.surface }}
            >
              <QRCode
                value={link.url}
                size={m.tx(200)}
                backgroundColor={color.surface}
                color={color.ink}
              />
            </View>
            <Txt weight="semibold">
              {tr("invite.validTill", { date: formatDate(locale, new Date(link.expires_at)) })}
            </Txt>
            <Txt size="small" tone="secondary">
              {tr("invite.once")}
            </Txt>
            <Button
              label={tr("invite.copy")}
              kind="secondary"
              onPress={() => void Clipboard.setStringAsync(link.url).then(() => setCopied(true))}
            />
            {copied && <Note>{tr("invite.copied")}</Note>}
            <Txt weight="semibold">{tr("invite.messageLanguage")}</Txt>
            <View style={s.rowWrap}>
              <Chip label="English" selected={lang === "en"} onPress={() => setLang("en")} />
              <Chip label="తెలుగు" selected={lang === "te"} onPress={() => setLang("te")} />
              <Chip label="हिन्दी" selected={lang === "hi"} onPress={() => setLang("hi")} />
            </View>
            <Button
              label={tr("invite.whatsapp")}
              onPress={() =>
                void Linking.openURL(
                  whatsAppShareUrl(
                    t(lang, "invite.share.resident", {
                      name: firstName,
                      property,
                      link: link.url,
                      date,
                    }),
                  ),
                )
              }
            />
            <Txt size="small" tone="secondary">
              {tr("invite.whatsappHelp")}
            </Txt>
            <Button
              label={tr("invite.revoke")}
              kind="secondary"
              onPress={() => void revoke()}
              disabled={busy}
            />
          </>
        )}
      </Sheet>
    </View>
  );
}
