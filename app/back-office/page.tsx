"use client";

import { Activity, Issues } from "./parts";

// Overview: what needs attention, then activity for every client.
export default function OverviewPage() {
  return (
    <>
      <h2 className="bo-title">Overview</h2>
      <Issues />
      <Activity />
    </>
  );
}
