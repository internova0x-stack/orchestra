import { test } from "node:test";
import assert from "node:assert/strict";
import { plainText } from "../lib/plainText.ts";

test("Alexis's replies reach people as plain text: no bold or heading marks", () => {
  assert.equal(plainText("**Action:** Recall the $14,500.00 payout."), "Action: Recall the $14,500.00 payout.");
  assert.equal(plainText("## What happens next\n- **Reference:** ESC-1042\n* Updates by text"), "What happens next\n- Reference: ESC-1042\n- Updates by text");
  assert.equal(plainText("Reference KSTRL INV 2O45, fee £25.00 (0.5%), 2*3 items"), "Reference KSTRL INV 2O45, fee £25.00 (0.5%), 2*3 items", "ordinary text is untouched");
  assert.equal(plainText("a stray ** mark"), "a stray  mark");
});
