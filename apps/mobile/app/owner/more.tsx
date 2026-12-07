import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { canSeeResidents, useOwner } from "@/owner";
import { Row, Screen, s } from "@/screen";
import { Txt } from "@/ui";

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Txt size="small" weight="semibold" tone="muted" accessibilityRole="header">
        {title}
      </Txt>
      <View style={s.card}>{children}</View>
    </View>
  );
}

/**
 * More (Srini, 2026-12-07): everything that isn't a tab, in the web console's groups: Daily (complaints), Money
 * (income & expenses, expense claims), Residents (requests, bed map), Property (compliance, reviews, the listing
 * editor and Add property on the web), Team & account (account, actions waiting to send, the web console, tenant mode).
 */
export default function OwnerMore() {
  const { tr } = useLocale();
  const { role } = useOwner();
  const ops = canSeeResidents(role);
  return (
    <Screen title={tr("app.owner.more")} back={false}>
      <Group title={tr("oc.group.daily")}>
        <Row
          testID="more-complaints"
          label={tr("oc.nav.complaints")}
          onPress={() => router.navigate("/owner/complaints")}
        />
      </Group>
      <Group title={tr("oc.group.money")}>
        {ops && <Row label={tr("book.app.title")} onPress={() => router.push("/owner/book")} />}
        {role === "owner" && (
          <Row label={tr("claims.title")} onPress={() => router.push("/owner/claims")} />
        )}
        <Row label={tr("claims.submit.title")} onPress={() => router.push("/owner/expense")} />
      </Group>
      {ops && (
        <Group title={tr("oc.group.residents")}>
          <Row
            testID="more-requests"
            label={tr("app.owner.requests")}
            onPress={() => router.navigate("/owner/requests")}
          />
          <Row
            testID="more-beds"
            label={tr("oc.nav.beds")}
            onPress={() => router.navigate("/owner/beds")}
          />
        </Group>
      )}
      {ops && (
        <Group title={tr("oc.group.property")}>
          <Row label={tr("oc.nav.compliance")} onPress={() => router.push("/owner/compliance")} />
          <Row label={tr("oc.nav.reviews")} onPress={() => router.push("/owner/reviews")} />
          {WEB_URL ? (
            <Row
              label={tr("oc.nav.listing")}
              detail={tr("app.owner.listingHelp")}
              onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/owner/listing`)}
            />
          ) : null}
          {/* Add property (Srini, 2026-12-07): owners; the form is on the web console. */}
          {role === "owner" && WEB_URL ? (
            <Row
              testID="more-add-property"
              label={tr("oc.addProperty")}
              detail={tr("app.owner.opensWeb")}
              onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/owner/properties/new`)}
            />
          ) : null}
        </Group>
      )}
      <Group title={tr("oc.group.team")}>
        <Row label={tr("nav.account")} onPress={() => router.push("/owner/account")} />
        <Row label={tr("app.queue.title")} onPress={() => router.push("/owner/queue")} />
        {ops && WEB_URL ? (
          <Row
            label={tr("app.owner.webConsole")}
            detail={tr("app.owner.webConsoleHelp")}
            onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/owner`)}
          />
        ) : null}
        <Row label={tr("app.mode.tenant")} onPress={() => router.replace("/")} />
      </Group>
    </Screen>
  );
}
