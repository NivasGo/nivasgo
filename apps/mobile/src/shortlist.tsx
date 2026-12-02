import { addToShortlist, removeFromShortlist, shortlistIds } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { useEffect, useState } from "react";
import { deviceShortlist, setDeviceShortlisted } from "@/device-shortlist";
import { useLocale } from "@/locale";
import { useSession } from "@/session";

/** Shortlist state for one listing. Logged out: kept on this device, merged into the account at login. */
export function useShortlisted(propertyId: string | undefined) {
  const { user, withAuth } = useSession();
  const { locale } = useLocale();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!propertyId) return;
    let alive = true;
    if (!user) {
      void deviceShortlist().then((ids) => alive && setSaved(ids.includes(propertyId)));
      return () => {
        alive = false;
      };
    }
    withAuth((client) => shortlistIds({ client })).then((r) => {
      if (alive && r?.data) setSaved(r.data.property_ids.includes(propertyId));
    });
    return () => {
      alive = false;
    };
  }, [user, propertyId, withAuth]);

  const toggle = async () => {
    if (!propertyId) return;
    if (!user) {
      const next = !saved;
      setSaved(next);
      await setDeviceShortlisted(propertyId, next);
      return;
    }
    const next = !saved;
    setSaved(next);
    setBusy(true);
    setError(null);
    const call = next ? addToShortlist : removeFromShortlist;
    const r = await withAuth((client) => call({ client, path: { property_id: propertyId } }));
    setBusy(false);
    if (!r?.data) {
      setSaved(!next);
      setError(
        errorMessage(
          locale,
          (r?.error as { code?: string } | undefined)?.code ?? "unauthenticated",
        ),
      );
    }
  };
  return { saved, busy, error, toggle };
}
