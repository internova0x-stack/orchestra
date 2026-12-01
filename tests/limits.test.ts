import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// Where a person steps in is an internal control (Tomi, Dec 1): caps and per-customer counts before review go to the
// activity panel, never into what Alexis is told, so she can't repeat them to a customer.
const files = ["lib/tools.ts", ...readdirSync("lib/tools").filter((f) => f.endsWith(".ts")).map((f) => `lib/tools/${f}`)];
const src = files.map((f) => [f, readFileSync(f, "utf8")] as const);

test("every review refusal tells Alexis a fixed sentence (no figures) plus the internal-limit rule", () => {
  let n = 0;
  for (const [f, s] of src) {
    for (const m of s.matchAll(/refuseForReview\(([\s\S]*?)\);/g)) {
      n++;
      // ctx, tool, input, staff (may carry the figure), next (for Alexis: a plain string, no interpolation), short
      assert.match(m[1], /,\s*`[^`]*`,\s*"[^"$`]+",\s*[`"]/, `${f}: the text for Alexis must be a plain string: ${m[1].slice(0, 120)}`);
    }
  }
  assert.ok(n >= 11, `found ${n} review refusals`);
});

test("no refusal or confirmation tells Alexis a cap's value", () => {
  for (const [f, s] of src) {
    for (const m of s.matchAll(/\b(refuse|confirmFirst)\(([\s\S]*?)\);/g)) {
      const args = m[2];
      assert.doesNotMatch(args, /\bcap\b[^`]*\$\{|\$\{[^}]*\}[^`]*\bcap\b|limit I can act on/i, `${f}: ${args.slice(0, 160)}`);
    }
  }
});
