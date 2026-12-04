/*
 * Unit tests: StudyPlan.generate (FR 17, FR 18).
 *
 * Techniques
 *   EC   equivalence partitioning
 *   BVA  boundary value analysis
 *
 * The clock is fixed at Monday 30 November 2026, 08:00 in New York, and the
 * process time zone is set to America/New_York, so the schedule is the same on
 * any machine. Every model call that would reach the database is a stub; the
 * StudySession.create stub records the sessions the planner produces.
 */
import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import StudyPlan from "../src/models/StudyPlan.js";
import StudySession from "../src/models/StudySession.js";
import Availability from "../src/models/Availability.js";
import Assignment from "../src/models/Assignment.js";

mongoose.set("bufferCommands", false);

const NOW = new Date("2026-11-30T13:00:00Z"); /* Monday 08:00 in New York */
const HOUR = 60 * 60 * 1000;
let savedTZ;

beforeEach(() => {
  savedTZ = process.env.TZ;
  process.env.TZ = "America/New_York";
});
afterEach(() => {
  if (savedTZ === undefined) delete process.env.TZ;
  else process.env.TZ = savedTZ;
});

/*
 * Stubs the data layer and fixes the clock. Returns the list that collects
 * every session the planner creates.
 */
function setUp(t, { assignments = [], slots = [], kept = [] }) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });

  const plan = new StudyPlan({ planId: 1, userId: 1 });
  t.mock.method(plan, "save", async () => plan);
  t.mock.method(StudyPlan, "findOne", () => ({ sort: async () => plan }));

  const docs = assignments.map((a, i) => {
    const d = new Assignment({ taskId: i + 1, userId: 1, courseId: 1, title: `A${i + 1}`, gradeWeight: 10, ...a });
    t.mock.method(d, "save", async () => d);
    return d;
  });
  t.mock.method(Assignment, "find", async () => docs);
  t.mock.method(Availability, "find", async () => slots.map((s) => new Availability({ userId: 1, ...s })));

  const created = [];
  t.mock.method(StudySession, "deleteMany", async () => ({}));
  t.mock.method(StudySession, "find", async () => kept);
  t.mock.method(StudySession, "create", async (s) => {
    created.push(s);
    return s;
  });
  return created;
}

const hoursOf = (s) => (s.endTime - s.startTime) / HOUR;
const total = (list) => list.reduce((sum, s) => sum + hoursOf(s), 0);
const evenings = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => ({
  dayOfWeek: d,
  startTime: "18:00",
  endTime: "21:00",
}));

describe("StudyPlan.generate", () => {
  test("SP-01 [EC] all estimated hours are scheduled before the due date", async (t) => {
    const created = setUp(t, {
      assignments: [{ dueDate: new Date("2026-12-04T23:00:00Z"), estimatedHours: 5 }],
      slots: evenings,
    });
    await StudyPlan.generate(1);
    assert.equal(total(created), 5);
    for (const s of created) assert.ok(s.startTime >= NOW, "no session in the past");
  });

  /* One sitting per window: 2 h on Monday, 2 h on Tuesday, the last hour on Wednesday. */
  test("SP-02 [BVA] no single sitting is longer than 2 hours", async (t) => {
    const created = setUp(t, {
      assignments: [{ dueDate: new Date("2026-12-04T23:00:00Z"), estimatedHours: 5 }],
      slots: evenings,
    });
    await StudyPlan.generate(1);
    assert.deepEqual(created.map(hoursOf), [2, 2, 1]);
  });

  test("SP-03 [BVA] no session runs past the moment the assignment is due", async (t) => {
    /* Due Monday 19:00 New York, inside the 18:00 to 21:00 window. */
    const due = new Date("2026-12-01T00:00:00Z");
    const created = setUp(t, {
      assignments: [{ dueDate: due, estimatedHours: 3 }],
      slots: evenings,
    });
    await StudyPlan.generate(1);
    assert.ok(created.length > 0, "something is scheduled before it is due");
    for (const s of created) {
      assert.ok(s.endTime <= due, `session ends ${s.endTime.toISOString()}, due ${due.toISOString()}`);
    }
  });

  test("SP-04 [BVA] a date picked as tomorrow can use tomorrow's free time", async (t) => {
    const created = setUp(t, {
      assignments: [{ dueDate: "2026-12-01", estimatedHours: 2 }],
      slots: [{ dayOfWeek: "Tue", startTime: "09:00", endTime: "12:00" }],
    });
    await StudyPlan.generate(1);
    assert.equal(total(created), 2, "the Tuesday morning window is used");
  });

  test("SP-05 [EC] an assignment with no estimated hours gets no sessions", async (t) => {
    const created = setUp(t, {
      assignments: [{ dueDate: new Date("2026-12-04T23:00:00Z"), estimatedHours: 0 }],
      slots: evenings,
    });
    await StudyPlan.generate(1);
    assert.equal(created.length, 0);
  });

  test("SP-06 [EC] no availability means no sessions", async (t) => {
    const created = setUp(t, {
      assignments: [{ dueDate: new Date("2026-12-04T23:00:00Z"), estimatedHours: 4 }],
      slots: [],
    });
    await StudyPlan.generate(1);
    assert.equal(created.length, 0);
  });

  test("SP-07 [BVA] a window that ended earlier today is not used", async (t) => {
    const created = setUp(t, {
      assignments: [{ dueDate: new Date("2026-12-10T23:00:00Z"), estimatedHours: 1 }],
      slots: [{ dayOfWeek: "Mon", startTime: "06:00", endTime: "07:30" }],
    });
    await StudyPlan.generate(1);
    assert.equal(created.length, 1);
    assert.equal(created[0].startTime.toISOString(), "2026-12-07T11:00:00.000Z", "next Monday 06:00");
  });

  test("SP-08 [EC] the higher priority assignment gets the earliest time", async (t) => {
    const created = setUp(t, {
      assignments: [
        { dueDate: new Date("2026-12-12T23:00:00Z"), estimatedHours: 2 },
        { dueDate: new Date("2026-12-02T23:00:00Z"), estimatedHours: 2 },
      ],
      slots: evenings,
    });
    await StudyPlan.generate(1);
    assert.equal(created[0].assignmentId, 2);
  });

  test("SP-09 [EC] time already used by a completed session is not booked again", async (t) => {
    const kept = [
      { startTime: new Date("2026-11-30T23:00:00Z"), endTime: new Date("2026-12-01T01:00:00Z"), isCompleted: true },
    ];
    const created = setUp(t, {
      assignments: [{ dueDate: new Date("2026-12-04T23:00:00Z"), estimatedHours: 1 }],
      slots: evenings,
      kept,
    });
    await StudyPlan.generate(1);
    assert.equal(created[0].startTime.toISOString(), "2026-12-01T01:00:00.000Z", "Monday 20:00, after the kept session");
  });
});

describe("StudySession and StudyPlan.filterBy", () => {
  test("SP-10 [EC] a session can be marked complete and reports its length", async (t) => {
    const s = new StudySession({ planId: 1, assignmentId: 1, startTime: NOW, endTime: new Date(NOW.getTime() + 1.5 * HOUR) });
    t.mock.method(s, "save", async () => s);
    await s.markComplete();
    assert.equal(s.isCompleted, true);
    assert.equal(s.durationHours(), 1.5);
  });

  test("SP-11 [BVA] the week filter asks for today through the next seven days", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    let query = null;
    t.mock.method(StudySession, "find", (q) => {
      query = q;
      return { sort: async () => [] };
    });
    await new StudyPlan({ planId: 1, userId: 1 }).filterBy({ scope: "week" });
    assert.equal(query.startTime.$gte.toISOString(), "2026-11-30T05:00:00.000Z", "Monday 00:00 New York");
    assert.equal(query.startTime.$lt.toISOString(), "2026-12-07T05:00:00.000Z", "the next Monday 00:00");
  });

  test("SP-12 [EC] the course filter keeps only that course's sessions", async (t) => {
    const sessions = [{ assignmentId: 1 }, { assignmentId: 2 }, { assignmentId: 3 }];
    t.mock.method(StudySession, "find", () => ({ sort: async () => sessions }));
    t.mock.method(Assignment, "find", () => ({ select: async () => [{ taskId: 2 }] }));
    const kept = await new StudyPlan({ planId: 1, userId: 1 }).filterBy({ courseId: "5" });
    assert.deepEqual(kept.map((s) => s.assignmentId), [2]);
    assert.deepEqual(Assignment.find.mock.calls[0].arguments[0], { courseId: 5 });
  });
});

describe("StudyPlan.generate: last 15 minutes before the due time", () => {
  /* Due Monday 19:00 New York. The only free window opens 14, 15 or 16 minutes before that. */
  const due = new Date("2026-12-01T00:00:00Z");
  const windowAt = (start) => ({ dayOfWeek: "Mon", startTime: start, endTime: "21:00" });

  test("SP-13 [BVA] a window opening 15 minutes or less before the due time is skipped, 16 minutes is used", async (t) => {
    for (const [start, expected] of [["18:46", 0], ["18:45", 0], ["18:44", 1]]) {
      const created = setUp(t, { assignments: [{ dueDate: due, estimatedHours: 1 }], slots: [windowAt(start)] });
      await StudyPlan.generate(1);
      assert.equal(created.length, expected, `window opening at ${start}`);
      t.mock.restoreAll();
      t.mock.timers.reset();
    }
  });
});
