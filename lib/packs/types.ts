import type { Market } from "../rules.ts";
// What a use case's pack holds (Dec 4, docs/EXPANSION.md Part C step 2). See lib/packs/index.ts.

export interface DataKind { rule: string; label: string; tools: string[] }

export interface PackLine { id: string; name: string; tools: string[]; prompts: string[]; /** Rules only a client with this line gets. */ rules: string[] }

export interface Pack {
  /** The use case it is for (tenants.use_case). */
  useCase: string;
  name: string;
  /** Alexis's tools for this use case, by name (the engine's own come on top). */
  tools: string[];
  /** Of those, the lookups Alexis may run for a member of the team (staff mode). */
  staffTools: string[];
  /** The tool that runs the standard identity check for this use case (it shows the secure form). */
  identityTool: string;
  /** How Alexis names the two roles the identity check returns (full rights; information only). Banking keeps its own words. */
  roles?: { full: string; limited: string };
  /** The identity form's third question, and whether its second asks for the email on the account instead of the date
   *  of birth (a shop holds no date of birth). The form in an email link reads these; the tool's event carries the same. */
  identityLabel?: string;
  identitySecond?: "email";
  /** The other route offered once the identity check has ended (two failed tries). */
  otherRoute?: string;
  /** Alexis's instructions: files in prompts/, in order. */
  prompts: string[];
  /** The pack's rules: the rule ids, or every rule that isn't the engine's. */
  rules: string[] | "all others";
  /** Case categories: from a tool used, from a handoff's reason, from the customer's own words; examples for the Routing page. */
  categoryByTool: Record<string, string>;
  areaByTrigger: Record<string, string>;
  /** Handoff reasons that are this pack's own but name no area (Dec 11): with areaByTrigger's, they are offered to this pack's
   *  clients only (handoffTriggers in lib/packs/index.ts). */
  moreTriggers?: string[];
  categoryByWords: [RegExp, string][];
  categoryExamples: Record<string, string>;
  /** "What Alexis can see" switches and the tools behind each. */
  dataKinds: DataKind[];
  /** The client's system Alexis reads and acts through. */
  connector: string;
  /** Business lines within the use case (online commerce: shop, rides, food; Dec 9): each line's own tools and instructions. A
   *  client's tenants.lines picks its lines (null: every line); the pack's other tools are shared by every line. */
  lines?: PackLine[];
  /** Tools that only make sense in some markets (docs/EXPANSION.md Part A step 3); a tool not listed works in every market. */
  toolMarkets?: Record<string, Market[]>;
}
