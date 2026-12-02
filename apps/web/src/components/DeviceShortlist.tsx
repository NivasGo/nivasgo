"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { deviceShortlist } from "@/lib/device-shortlist";

/** Visitors: puts the ids saved on this device in the URL so the page can show their cards. */
export function DeviceShortlist({ shown }: { shown: string[] }) {
  const router = useRouter();
  useEffect(() => {
    const ids = deviceShortlist();
    if (ids.join(",") !== shown.join(",")) {
      router.replace(ids.length ? `/shortlist?ids=${ids.join(",")}` : "/shortlist");
    }
  }, [router, shown]);
  return null;
}
