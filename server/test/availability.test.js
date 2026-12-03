/*
 * Unit tests: Availability (FR 16, NFR 11).
 *
 * Techniques
 *   EC   equivalence partitioning
 *   BVA  boundary value analysis
 *
 * Availability.find and Availability.create are replaced by stubs. The find
 * stub returns only the stored slots for the requested weekday, the way the
 * database query would.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Availability, { toMinutes } from "../src/models/Availability.js";

mongoose.set("bufferCommands", false);

/* Stubs the data layer with a fixed set of existing slots. */
function stubSlots(t, existing = []) {
  const stored = existing.map((s) => new Availability({ userId: 1, ...s }));
  t.mock.method(Availability, "find", async (q) =>
    stored.filter((s) => s.userId === q.userId && (!q.dayOfWeek || s.dayOfWeek === q.dayOfWeek))
  );
  t.mock.method(Availability, "create", async (doc) => new Availability(doc));
}

const slot = (startTime, endTime, dayOfWeek = "Mon") => ({ userId: 1, dayOfWeek, startTime, endTime });

describe("toMinutes", () => {
  test("AV-01 [EC] a valid time converts to minutes after midnight", () => {
    assert.equal(toMinutes("09:30"), 570);
  });

  test("AV-02 [BVA] the first and last minute of the day", () => {
    assert.equal(toMinutes("00:00"), 0);
    assert.equal(toMinutes("23:59"), 1439);
  });

  test("AV-03 [BVA] one past the last valid hour and minute is rejected", () => {
    assert.ok(Number.isNaN(toMinutes("24:00")));
    assert.ok(Number.isNaN(toMinutes("23:60")));
  });

  test("AV-04 [EC] badly formed values are rejected", () => {
    for (const bad of ["9:30", "0930", "evening", "", null, undefined, "09:30pm"]) {
      assert.ok(Number.isNaN(toMinutes(bad)), `expected ${JSON.stringify(bad)} to be rejected`);
    }
  });

  test("AV-05 [EC] surrounding spaces are ignored", () => {
    assert.equal(toMinutes(" 09:30 "), 570);
  });
});

describe("Availability.durationHours and weeklyHours", () => {
  test("AV-06 [EC] the length of one slot in hours", () => {
    assert.equal(new Availability(slot("18:00", "21:30")).durationHours(), 3.5);
  });

  test("AV-07 [EC] weekly hours add up every slot", async (t) => {
    stubSlots(t, [slot("18:00", "21:00"), slot("09:00", "13:00", "Tue"), slot("10:00", "10:20", "Sat")]);
    assert.equal(await Availability.weeklyHours(1), 7.33);
  });

  test("AV-08 [BVA] no slots gives zero hours", async (t) => {
    stubSlots(t, []);
    assert.equal(await Availability.weeklyHours(1), 0);
  });
});

describe("Availability.addSlot", () => {
  test("AV-09 [EC] a valid slot is created", async (t) => {
    stubSlots(t);
    const s = await Availability.addSlot(slot("18:00", "21:00"));
    assert.equal(s.startTime, "18:00");
    assert.equal(Availability.create.mock.callCount(), 1);
  });

  test("AV-10 [EC] an unknown weekday is rejected", async (t) => {
    stubSlots(t);
    for (const day of ["Monday", "mon", "", undefined]) {
      const bad = { userId: 1, dayOfWeek: day, startTime: "09:00", endTime: "10:00" };
      await assert.rejects(Availability.addSlot(bad), { status: 400 }, `day ${day}`);
    }
    assert.equal(Availability.create.mock.callCount(), 0);
  });

  test("AV-11 [EC] a badly formed time is rejected", async (t) => {
    stubSlots(t);
    await assert.rejects(Availability.addSlot(slot("9am", "10:00")), { status: 400 });
    await assert.rejects(Availability.addSlot(slot("09:00", "25:00")), { status: 400 });
  });

  test("AV-12 [BVA] end equal to start is rejected, one minute later is accepted", async (t) => {
    stubSlots(t);
    await assert.rejects(Availability.addSlot(slot("09:00", "09:00")), { status: 400 });
    await assert.rejects(Availability.addSlot(slot("09:00", "08:59")), { status: 400 });
    const ok = await Availability.addSlot(slot("09:00", "09:01"));
    assert.equal(ok.durationHours(), 1 / 60);
  });

  test("AV-13 [EC] a slot overlapping an existing one is rejected", async (t) => {
    stubSlots(t, [slot("09:00", "12:00")]);
    for (const [s, e] of [["11:00", "13:00"], ["08:00", "10:00"], ["10:00", "11:00"], ["08:00", "13:00"]]) {
      await assert.rejects(Availability.addSlot(slot(s, e)), { status: 409 }, `${s}-${e}`);
    }
  });

  test("AV-14 [BVA] a slot that only touches an existing one is accepted", async (t) => {
    stubSlots(t, [slot("09:00", "12:00")]);
    await Availability.addSlot(slot("12:00", "13:00"));
    await Availability.addSlot(slot("08:00", "09:00"));
    assert.equal(Availability.create.mock.callCount(), 2);
  });

  test("AV-15 [BVA] one minute of overlap is rejected", async (t) => {
    stubSlots(t, [slot("09:00", "12:00")]);
    await assert.rejects(Availability.addSlot(slot("11:59", "13:00")), { status: 409 });
    await assert.rejects(Availability.addSlot(slot("08:00", "09:01")), { status: 409 });
  });

  test("AV-16 [EC] the same times on a different day are accepted", async (t) => {
    stubSlots(t, [slot("09:00", "12:00", "Mon")]);
    const s = await Availability.addSlot(slot("09:00", "12:00", "Tue"));
    assert.equal(s.dayOfWeek, "Tue");
  });
});
