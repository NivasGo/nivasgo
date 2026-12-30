import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { canSeeResidents, useOwner } from "@/owner";
import { PropertyLine } from "@/PropertyLine";
import { Row, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { Txt } from "@/ui";

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "";

function Group({ title, children }: { title: string; children: ReactNode }) {
  const s = useScreenStyles();
  const m = useMetrics();
  return (
    <View style={{ gap: m.sp(6) }}>
      <Txt size="small" weight="semibold" tone="muted" accessibilityRole="header">
        {title}
      </Txt>
      <View style={s.panelList}>{children}</View>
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
    <Screen title={tr("app.owner.more")} back={false} brand right={<PropertyLine compact />}>
      <Group title={tr("oc.group.daily")}>
        <Row
          testID="more-complaints"
          icon="alert"
          label={tr("oc.nav.complaints")}
          onPress={() => router.navigate("/owner/complaints")}
        />
      </Group>
      <Group title={tr("oc.group.money")}>
        {ops && (
          <Row icon="rupee" label={tr("uo.title")} onPress={() => router.push("/owner/upi")} />
        )}
        {role === "owner" && (
          <Row
            icon="card"
            label={tr("uo.ps.title")}
            onPress={() => router.push("/owner/payment-settings")}
          />
        )}
        {ops && (
          <Row
            icon="book"
            label={tr("book.app.title")}
            onPress={() => router.push("/owner/book")}
          />
        )}
        {role === "owner" && (
          <Row
            icon="wallet"
            label={tr("claims.title")}
            onPress={() => router.push("/owner/claims")}
          />
        )}
        <Row
          icon="plus"
          label={tr("claims.submit.title")}
          onPress={() => router.push("/owner/expense")}
        />
      </Group>
      {ops && (
        <Group title={tr("oc.group.residents")}>
          <Row
            testID="more-requests"
            icon="inbox"
            label={tr("app.owner.requests")}
            onPress={() => router.navigate("/owner/requests")}
          />
          <Row
            testID="more-beds"
            icon="pg"
            label={tr("oc.nav.beds")}
            onPress={() => router.navigate("/owner/beds")}
          />
        </Group>
      )}
      {ops && (
        <Group title={tr("oc.group.property")}>
          <Row
            icon="shield"
            label={tr("oc.nav.compliance")}
            onPress={() => router.push("/owner/compliance")}
          />
          <Row
            icon="star"
            label={tr("oc.nav.reviews")}
            onPress={() => router.push("/owner/reviews")}
          />
          <Row
            testID="more-photos"
            icon="camera"
            label={tr("pe.app.photos")}
            detail={tr("pe.app.photosHelp")}
            onPress={() => router.push("/owner/photos")}
          />
          {WEB_URL ? (
            <Row
              icon="list"
              label={tr("oc.nav.listing")}
              detail={tr("app.owner.listingHelp")}
              onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/owner/listing`)}
            />
          ) : null}
          {/* Add property (Srini, 2026-12-07): owners; the form is on the web console. */}
          {role === "owner" && WEB_URL ? (
            <Row
              testID="more-add-property"
              icon="plus"
              label={tr("oc.addProperty")}
              detail={tr("app.owner.opensWeb")}
              onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/owner/properties/new`)}
            />
          ) : null}
        </Group>
      )}
      <Group title={tr("oc.group.team")}>
        <Row icon="user" label={tr("nav.account")} onPress={() => router.push("/owner/account")} />
        <Row
          icon="refresh"
          label={tr("app.queue.title")}
          onPress={() => router.push("/owner/queue")}
        />
        {ops && WEB_URL ? (
          <Row
            icon="office"
            label={tr("app.owner.webConsole")}
            detail={tr("app.owner.webConsoleHelp")}
            onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/owner`)}
          />
        ) : null}
        <Row
          icon="home"
          label={tr("app.mode.tenant")}
          onPress={() => router.replace("/")}
          testID="more-tenant-mode"
        />
      </Group>
    </Screen>
  );
}
