import { resolveRequestLink } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text } from "react-native";
import { useLocale } from "@/locale";
import { Screen } from "@/screen";
import { useSession } from "@/session";
import { color, TEXT_SCALING, useType } from "@/theme";

/**
 * The short link of an SMS or push (/r/<code>, src/links.ts): resolves the code for the signed-in owner, then opens
 * that request (the Accept sheet or reasons when the code says so). Resolving only reads; nothing is answered.
 */
export default function OwnerRequestLink() {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const type = useType();
  const { code } = useLocalSearchParams<{ code?: string }>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!code) return;
    void withAuth((client) => resolveRequestLink({ client, path: { code } })).then((r) => {
      if (r?.data) {
        const { kind, request_id: id, reply } = r.data;
        router.replace(
          (kind === "booking"
            ? `/owner/requests?booking=${id}${reply ? `&reply=${reply}` : ""}`
            : "/owner/requests") as never,
        );
      } else {
        setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
      }
    });
  }, [code, withAuth]);

  return (
    <Screen title={tr("owner.requestsTitle")}>
      {error ? (
        <Text
          {...TEXT_SCALING}
          style={[type(locale, "medium"), { color: color.ink }]}
          accessibilityRole="alert"
        >
          {error === "request_link_expired"
            ? `${tr("owner.linkExpiredTitle")}. ${tr("owner.linkExpiredBody")}`
            : errorMessage(locale, error)}
        </Text>
      ) : (
        <ActivityIndicator color={color.ink} />
      )}
    </Screen>
  );
}
