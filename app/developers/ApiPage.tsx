"use client";

import { useEffect, useState } from "react";
import { ApiReference } from "./Reference";

/** The API reference for the signed-in client's use case: the Events API and its proactive updates are for payments and
 *  banking only (the same check as Developers → Resources: the client's connector is the Bank Connector). */
export function ApiReferenceForClient() {
  const [banking, setBanking] = useState<boolean | null>(null);
  useEffect(() => {
    fetch("/api/admin/bank", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
      .then((j) => setBanking(j ? !j.connector || j.connector.party === "bank" : true)).catch(() => setBanking(true));
  }, []);
  if (banking === null) return null;
  return <ApiReference banking={banking} />;
}
