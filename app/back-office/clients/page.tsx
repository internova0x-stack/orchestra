"use client";

import { Clients, useMe } from "../parts";

// Clients: the list, adding one, and each client's page (details, issues, activity, onboarding, its copy if dedicated).
export default function ClientsPage() {
  const me = useMe();
  return (
    <>
      <h2 className="bo-title">Clients</h2>
      <Clients canManage={Boolean(me.can.clients_manage)} canRead={Boolean(me.can.conversations_open)} onChange={() => {}} />
    </>
  );
}
