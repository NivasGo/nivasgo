"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { mergeShortlistAction } from "@/app/shortlist/actions";
import { clearDeviceShortlist, deviceShortlist } from "@/lib/device-shortlist";

/** Once logged in: listings saved on this device before login join the account's shortlist. */
export function ShortlistSync() {
  const router = useRouter();
  useEffect(() => {
    const ids = deviceShortlist();
    if (!ids.length) return;
    void mergeShortlistAction(ids).then((ok) => {
      if (!ok) return;
      clearDeviceShortlist();
      router.refresh();
    });
  }, [router]);
  return null;
}
