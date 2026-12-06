import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { canSeeResidents, useOwner } from "@/owner";
import { Row, Screen, s } from "@/screen";
import { Chip, Txt } from "@/ui";

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "";

/** More: income & expenses, expense claims (owner approves; everyone submits), compliance and CCTV, reviews, actions waiting to send, the listing editor and the web console (both on
 * the web), switch property or mode. */
export default function OwnerMore() {
  const { tr } = useLocale();
  const { properties, property, choose, role } = useOwner();
  const ops = canSeeResidents(role);
  return (
    <Screen title={tr("app.owner.more")} back={false}>
      {properties && properties.length > 1 && (
        <View style={{ gap: 8 }}>
          <Txt size="small" weight="medium" tone="secondary">
            {tr("oc.switchProperty")}
          </Txt>
          <View style={s.rowWrap}>
            {properties.map((p) => (
              <Chip
                key={p.id}
                label={p.name}
                selected={p.id === property?.id}
                onPress={() => choose(p.id)}
              />
            ))}
          </View>
        </View>
      )}
      <View style={s.card}>
        {ops && <Row label={tr("book.app.title")} onPress={() => router.push("/owner/book")} />}
        {role === "owner" && (
          <Row label={tr("claims.title")} onPress={() => router.push("/owner/claims")} />
        )}
        <Row label={tr("claims.submit.title")} onPress={() => router.push("/owner/expense")} />
        <Row
          testID="more-complaints"
          label={tr("oc.nav.complaints")}
          onPress={() => router.navigate("/owner/complaints")}
        />
        {ops && (
          <Row
            testID="more-tasks"
            label={tr("oc.nav.tasks")}
            onPress={() => router.navigate("/owner/tasks")}
          />
        )}
        {ops && (
          <Row label={tr("oc.nav.compliance")} onPress={() => router.push("/owner/compliance")} />
        )}
        {ops && <Row label={tr("oc.nav.reviews")} onPress={() => router.push("/owner/reviews")} />}
        <Row label={tr("app.queue.title")} onPress={() => router.push("/owner/queue")} />
        {ops && WEB_URL && (
          <Row
            label={tr("oc.nav.listing")}
            detail={tr("app.owner.listingHelp")}
            onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/owner/listing`)}
          />
        )}
        {ops && WEB_URL && (
          <Row
            label={tr("app.owner.webConsole")}
            detail={tr("app.owner.webConsoleHelp")}
            onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/owner`)}
          />
        )}
        <Row label={tr("app.mode.tenant")} onPress={() => router.replace("/")} />
        <Row label={tr("nav.account")} onPress={() => router.push("/owner/account")} />
      </View>
    </Screen>
  );
}
