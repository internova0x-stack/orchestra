// What Alexis can see (Tomi, Nov 27: banks won't expose data protected by regulation). One switch per kind of data on
// the Rules screen ("What Alexis can see"); a switch that's off refuses every tool that reads or acts on that data,
// before the bank is asked for anything, so nothing of it reaches Orkestra or the AI. The team's own actions
// (staff actions) aren't limited by these switches.

// The switches are each pack's (lib/packs/): banking's today.
import { allDataKinds, type DataKind } from "./packs/index.ts";
export type { DataKind };

export const DATA_KINDS: DataKind[] = allDataKinds();

/** The kind of data a tool reads, or null for tools that read no customer data (the knowledge base, a handoff). */
export function dataKindOf(tool: string): DataKind | null {
  return DATA_KINDS.find((k) => k.tools.includes(tool)) ?? null;
}
