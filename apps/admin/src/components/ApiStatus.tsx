import { checkApi } from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";

/** Server component: calls GET /v1/health through the generated client on every request. */
export async function ApiStatus({ locale }: { locale: Locale }) {
  const status = await checkApi(process.env.API_URL ?? "http://localhost:8000");
  const ok = status.state === "connected";
  return (
    <p
      role="status"
      data-testid="api-status"
      className={`inline-flex items-center gap-2 text-small ${ok ? "text-ink-subtle" : "text-danger"}`}
    >
      <span aria-hidden className={`size-2 rounded-full ${ok ? "bg-available" : "bg-danger"}`} />
      {ok
        ? `${t(locale, "api.connected")} · v${status.version}`
        : `${t(locale, "api.unreachable")} · ${status.reason}`}
    </p>
  );
}
