import {
  acceptInvite,
  getInviteLink,
  problemCode,
  type InviteAccepted,
  type InvitePreview,
} from "@nivasgo/api-client";
import { errorMessage, type MessageKey } from "@nivasgo/i18n";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { publicApi } from "@/data";
import { loginHrefFor } from "@/links";
import { useLocale } from "@/locale";
import { Note, Screen } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

/**
 * An invite link from WhatsApp or SMS (docs/adr/0036 §7): a resident joining the app for their stay, or a team
 * member joining a property. Anyone can read what the link is for; accepting needs a login (sign up or log in
 * here and come back). The token is never shown or logged. A resident whose consent is pending reads the privacy
 * notice summary and ticks "I agree" before accepting; accepting records it.
 */
export default function InviteScreen() {
  const { token = "" } = useLocalSearchParams<{ token: string }>();
  const { locale, tr } = useLocale();
  const session = useSession();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [done, setDone] = useState<InviteAccepted | null>(null);
  const [error, setError] = useState<string | null>(TOKEN.test(token) ? null : "invite_not_found");
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);

  const load = useCallback(async () => {
    if (!TOKEN.test(token)) return;
    const r = await getInviteLink({ client: publicApi, path: { token } });
    if (!r.data) return setError(problemCode(r.error));
    setPreview(r.data);
  }, [token]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const accept = async () => {
    setBusy(true);
    setError(null);
    const r = await session.withAuth((client) =>
      acceptInvite({
        client,
        path: { token },
        body: { agree_to_privacy_notice: agree, language: locale },
      }),
    );
    setBusy(false);
    if (!r?.data) return setError(r ? problemCode(r.error) : "network_error");
    setDone(r.data);
    await session.refreshMe(); // a team invite adds a role grant
  };

  const next = `/invite/${token}`;
  const property = (name: string | null | undefined) => name || tr("invite.page.propertyFallback");

  return (
    <Screen title={tr("invite.page.title")} onRefresh={() => void load()}>
      {error && <Note tone="danger">{errorMessage(locale, error)}</Note>}
      {!preview && !error && <StateView state="loading" />}
      {!error && preview?.status === "unavailable" && (
        <>
          <Txt weight="bold" size="h3">
            {tr("invite.page.goneTitle")}
          </Txt>
          <Txt>{tr("invite.page.goneBody")}</Txt>
        </>
      )}
      {preview?.status === "active" && done && (
        <>
          <Txt weight="bold" size="h3">
            {tr("invite.page.doneTitle")}
          </Txt>
          <Txt>
            {done.kind === "resident"
              ? tr("invite.page.doneResident", { property: property(done.property_name) })
              : tr("invite.page.doneTeam", {
                  property: property(done.property_name),
                  role: tr(`role.${done.role}` as MessageKey),
                })}
          </Txt>
          <Button
            label={
              done.kind === "resident" ? tr("invite.page.openStay") : tr("invite.page.openConsole")
            }
            onPress={() =>
              router.replace(done.kind === "resident" ? "/account/complaints" : "/owner")
            }
          />
        </>
      )}
      {preview?.status === "active" && !done && (
        <>
          <Txt>
            {preview.kind === "resident"
              ? tr("invite.page.resident", { property: property(preview.property_name) })
              : tr("invite.page.team", {
                  property: property(preview.property_name),
                  role: tr(`role.${preview.role}` as MessageKey),
                })}
          </Txt>
          {preview.consent_needed && (
            <>
              <Txt weight="bold">{tr("invite.page.noticeTitle")}</Txt>
              <Txt>{tr("invite.page.notice", { property: property(preview.property_name) })}</Txt>
            </>
          )}
          <Txt tone="secondary">{tr("invite.page.how")}</Txt>
          {session.ready && session.user ? (
            <>
              <Txt>
                {tr("invite.page.signedInAs", { name: session.user.name ?? session.user.phone })}
              </Txt>
              {preview.consent_needed && (
                <Chip
                  label={tr("invite.page.agree")}
                  selected={agree}
                  onPress={() => setAgree(!agree)}
                  testID="invite-agree"
                />
              )}
              <Button
                label={tr("invite.page.accept")}
                onPress={() => void accept()}
                disabled={busy || (preview.consent_needed === true && !agree)}
                testID="invite-accept"
              />
            </>
          ) : (
            session.ready && (
              <>
                <Button
                  label={tr("signup")}
                  onPress={() => router.push(`/signup?next=${encodeURIComponent(next)}` as never)}
                />
                <Button
                  kind="secondary"
                  label={tr("login")}
                  onPress={() => router.push(loginHrefFor(next) as never)}
                />
              </>
            )
          )}
        </>
      )}
    </Screen>
  );
}
