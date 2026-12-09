import { test } from "node:test";
import assert from "node:assert/strict";
import { addBusinessDays, addBusinessHours, businessDaysBetween, fromLocal, lastWeekday, local, subtractBusinessDays } from "../lib/time.ts";

test("business days skip the weekend", () => {
  const fri = fromLocal(2026, 10, 27, 10 * 60); // Friday 27 November, 10:00
  const mon = fromLocal(2026, 10, 30, 10 * 60);
  assert.equal(businessDaysBetween(fri, mon), 1);
  assert.equal(local(addBusinessDays(fri, 1)).d, 30);
});

test("two and a half business days back, then forward, is the same instant", () => {
  for (let d = 0; d < 7; d++) {
    const now = fromLocal(2026, 10, 23 + d, 11 * 60);
    const sent = subtractBusinessDays(now, 2.5);
    assert.ok(Math.abs(businessDaysBetween(sent, now) - 2.5) < 1e-6, `day ${d}`);
  }
});

test("business hours roll over to the next working morning", () => {
  const fri4pm = fromLocal(2026, 10, 27, 16 * 60);
  const due = local(addBusinessHours(fri4pm, 4));
  assert.equal(due.d, 30); // Monday
  assert.equal(due.minutes, 12 * 60); // 1 hour Friday + 3 hours Monday from 09:00
});

test("last Friday is always in the past week", () => {
  const sat = fromLocal(2026, 10, 28, 9 * 60);
  assert.equal(local(lastWeekday(sat, 5, 600)).d, 27);
  const fri = fromLocal(2026, 10, 27, 9 * 60);
  assert.equal(local(lastWeekday(fri, 5, 600)).d, 20);
});

// Dec 9: a turn runs in the customer's local time (withZone), not Lagos time for everyone.
test("dates and times follow the customer's zone inside a turn", async () => {
  const { withZone, setZone, zoneOf, zoneCity, dateTime, longDate, fromLocal, local } = await import("../lib/time.ts");
  const t = new Date(Date.UTC(2026, 11, 6, 22, 30)); // 23:30 in Lagos, 01:30 the next day in Nairobi
  assert.equal(dateTime(t), "6 December 2026, 23:30");
  assert.equal(withZone(zoneOf("KE"), () => dateTime(t)), "7 December 2026, 01:30");
  assert.equal(withZone(zoneOf("Kenya"), () => longDate(t)), "Monday 7 December 2026");
  assert.equal(withZone(zoneOf("ZA"), () => dateTime(t)), "7 December 2026, 00:30");
  assert.equal(zoneCity(zoneOf("United States")), "New York");
  assert.equal(zoneOf("Atlantis"), "Africa/Lagos");
  // setZone inside a run changes the rest of it (the customer identified mid-turn).
  assert.equal(withZone("Africa/Lagos", () => { setZone(zoneOf("KE")); return dateTime(t); }), "7 December 2026, 01:30");
  // Daylight saving: London is UTC in winter, UTC+1 in summer; fromLocal round-trips both.
  withZone(zoneOf("UK"), () => {
    assert.equal(dateTime(new Date(Date.UTC(2026, 0, 15, 12, 0))), "15 January 2026, 12:00");
    assert.equal(dateTime(new Date(Date.UTC(2026, 6, 15, 12, 0))), "15 July 2026, 13:00");
    const back = fromLocal(2026, 6, 15, 9 * 60);
    assert.equal(back.toISOString(), "2026-07-15T08:00:00.000Z");
    assert.equal(local(back).minutes, 9 * 60);
  });
});
