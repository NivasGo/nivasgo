import { Alert } from "react-native";
import { AuthenticatorSettings } from "@/Authenticator";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import { PasswordSettings } from "@/PasswordSettings";
import { router } from "expo-router";
import { AuthShell } from "@/AuthShell";
import { LegalFooter } from "@/LegalFooter";
import { Row } from "@/screen";
import { useSession } from "@/session";
import { Button, Txt } from "@/ui";

/** Owner mode's own Account screen (2026-12-05): password, authenticator and Log out, without leaving owner
 * mode for the tenant Account tab. */
export default function OwnerAccount() {
  const { tr } = useLocale();
  const session = useSession();
  const { items: queued } = useOffline();
  const user = session.user;
  const logout = () => {
    const waiting = queued.filter((x) => x.state === "waiting").length;
    if (!waiting) return void session.logout();
    // Queued owner actions are discarded at logout (nothing of the account stays on the phone): say so.
    Alert.alert(tr("logout"), tr("app.queue.logoutWarning", { n: waiting }), [
      { text: tr("account.cancel"), style: "cancel" },
      { text: tr("logout"), style: "destructive", onPress: () => void session.logout() },
    ]);
  };
  return (
    <AuthShell title="nav.account" back standalone>
      {user && (
        <Txt weight="semibold" testID="owner-logged-in-as">
          {tr("login.loggedInAs", { name: user.name ?? user.phone })}
        </Txt>
      )}
      <Row label={tr("account.data")} onPress={() => router.push("/account/privacy")} />
      <PasswordSettings />
      <AuthenticatorSettings />
      <Button kind="secondary" label={tr("logout")} onPress={logout} />
      <LegalFooter />
    </AuthShell>
  );
}
