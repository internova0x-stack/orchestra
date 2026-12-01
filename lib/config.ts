// Fixed settings for the demo. Everything a business can change lives in the `rules` table instead.

/** Claude Sonnet, as the Build Plan asks: the current Sonnet model id. */
export const MODEL = "claude-sonnet-5-5";

/** The small, fast model that checks a customer's photo for ID documents and cards before Alexis sees it (lib/imageScreen.ts). */
export const IMAGE_SCREEN_MODEL = "claude-haiku-5-5";

/**
 * The model for each side task (model costs step 2, Dec 1): set per task from the side-by-side check in
 * docs/model-costs/. Alexis's own conversations use MODEL.
 */
export const TASK_MODELS: { translate: string; case_notes: string; listen: string } = {
  // Haiku matched Sonnet on French and Pidgin conversations (16 of 16 each), at about 1/36 of the cost.
  translate: "claude-haiku-5-5",
  // Haiku kept mixing up who said or did what (29 of 36 against 34 of 36); these notes become the bank's CRM records.
  case_notes: MODEL,
  // Haiku matched Sonnet on category, urgency, fraud signal, references and amount (31 of 32 against 32 of 32), about 1/18 of the cost.
  listen: "claude-haiku-5-5",
};

/** Effort for Alexis's turns: multistep tool use, kept quick for the under-10-seconds target. */
export const EFFORT = "medium" as const;

/** Output cap per model call. Replies are short; streaming keeps long ones safe. */
export const MAX_TOKENS = 16000;

/** Safety stop for one customer message: model calls before giving up and escalating. */
export const MAX_STEPS = 10;

/** A verified session expires after this much inactivity (Guardrails). */
export const SESSION_IDLE_MINUTES = 15;

/** The demo's time zone: Lagos (WAT, UTC+1, no daylight saving). */
export const TZ_OFFSET_HOURS = 1;
export const TZ_LABEL = "Lagos time (WAT)";
