/*
 * Unit tests: Task, Assignment and GroupTask (FR 11 to FR 15, FR 28).
 *
 * Techniques
 *   EC   equivalence partitioning
 *   BVA  boundary value analysis
 *
 * Date tests pin the process time zone so the result does not depend on the
 * machine running them. Time zones are partitioned into three classes: west
 * of UTC (America/New_York), UTC itself, and east of UTC (Asia/Tokyo).
 *
 * save() is replaced by a stub on each document, so no database is needed.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Task from "../src/models/Task.js";
import Assignment from "../src/models/Assignment.js";
import GroupTask from "../src/models/GroupTask.js";
import Membership from "../src/models/Membership.js";

mongoose.set("bufferCommands", false);

const ZONES = ["America/New_York", "UTC", "Asia/Tokyo"];

/* Runs fn with the process time zone set to tz, then restores it. */
function inZone(tz, fn) {
  const previous = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

/* The local calendar date offset by n days, as the browser's date picker sends it. */
function dateInput(n) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/* Noon local time n days from today, as a full timestamp. */
function noonIn(n) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12, 0, 0);
}

const assignment = (dueDate, extra = {}) =>
  new Assignment({ title: "Essay", dueDate, userId: 1, courseId: 1, ...extra });

describe("Task.daysRemaining", () => {
  test("TA-01 [BVA] full timestamps: yesterday, today, tomorrow", () => {
    for (const tz of ZONES) {
      inZone(tz, () => {
        assert.equal(assignment(noonIn(-1)).daysRemaining(), -1, tz);
        assert.equal(assignment(noonIn(0)).daysRemaining(), 0, tz);
        assert.equal(assignment(noonIn(1)).daysRemaining(), 1, tz);
      });
    }
  });

  test("TA-02 [BVA] a date picked as tomorrow reports 1 day in every time zone", () => {
    for (const tz of ZONES) {
      inZone(tz, () => {
        assert.equal(assignment(dateInput(1)).daysRemaining(), 1, `in ${tz}`);
      });
    }
  });

  test("TA-03 [BVA] a date picked as today reports 0 days in every time zone", () => {
    for (const tz of ZONES) {
      inZone(tz, () => {
        assert.equal(assignment(dateInput(0)).daysRemaining(), 0, `in ${tz}`);
      });
    }
  });

  test("TA-04 [BVA] a date picked as yesterday reports -1 days in every time zone", () => {
    for (const tz of ZONES) {
      inZone(tz, () => {
        assert.equal(assignment(dateInput(-1)).daysRemaining(), -1, `in ${tz}`);
      });
    }
  });

  test("TA-05 [EC] a date picked a week ahead reports 7 days", () => {
    for (const tz of ZONES) {
      inZone(tz, () => {
        assert.equal(assignment(dateInput(7)).daysRemaining(), 7, `in ${tz}`);
      });
    }
  });
});

describe("Task.updateStatus", () => {
  test("TA-06 [EC] each of the three valid statuses is accepted and saved", async (t) => {
    for (const s of ["not_started", "in_progress", "completed"]) {
      const a = assignment(noonIn(3));
      t.mock.method(a, "save", async () => a);
      await a.updateStatus(s);
      assert.equal(a.status, s);
      assert.equal(a.save.mock.callCount(), 1);
    }
  });

  test("TA-07 [EC] invalid statuses are rejected and nothing is saved", async (t) => {
    for (const bad of ["done", "COMPLETED", "", undefined, null]) {
      const a = assignment(noonIn(3));
      t.mock.method(a, "save", async () => a);
      await assert.rejects(a.updateStatus(bad), { status: 400 }, `status ${bad}`);
      assert.equal(a.status, "not_started");
      assert.equal(a.save.mock.callCount(), 0);
    }
  });
});

describe("Assignment.setEffort", () => {
  test("TA-08 [BVA] 0 and just above 0 are accepted", async (t) => {
    for (const h of [0, 0.5, 12]) {
      const a = assignment(noonIn(3));
      t.mock.method(a, "save", async () => a);
      await a.setEffort(h);
      assert.equal(a.estimatedHours, h);
    }
  });

  test("TA-09 [BVA] just below 0 is rejected", async (t) => {
    const a = assignment(noonIn(3));
    t.mock.method(a, "save", async () => a);
    await assert.rejects(a.setEffort(-0.5), { status: 400 });
    assert.equal(a.save.mock.callCount(), 0);
  });

  test("TA-10 [EC] a numeric string is accepted", async (t) => {
    const a = assignment(noonIn(3));
    t.mock.method(a, "save", async () => a);
    await a.setEffort("3.5");
    assert.equal(a.estimatedHours, 3.5);
  });

  test("TA-11 [EC] non-numeric values are rejected", async (t) => {
    for (const bad of ["abc", "", "   ", null, true, [], undefined]) {
      const a = assignment(noonIn(3), { estimatedHours: 6 });
      t.mock.method(a, "save", async () => a);
      await assert.rejects(a.setEffort(bad), { status: 400 }, `expected ${JSON.stringify(bad)} to be rejected`);
      assert.equal(a.estimatedHours, 6);
    }
  });
});

describe("Assignment.setWeight", () => {
  test("TA-12 [BVA] 0, 1, 99 and 100 are accepted", async (t) => {
    for (const w of [0, 1, 99, 100]) {
      const a = assignment(noonIn(3));
      t.mock.method(a, "save", async () => a);
      await a.setWeight(w);
      assert.equal(a.gradeWeight, w);
    }
  });

  test("TA-13 [BVA] -1 and 101 are rejected", async (t) => {
    for (const w of [-1, 101]) {
      const a = assignment(noonIn(3));
      t.mock.method(a, "save", async () => a);
      await assert.rejects(a.setWeight(w), { status: 400 }, `weight ${w}`);
    }
  });

  test("TA-14 [EC] non-numeric values are rejected", async (t) => {
    for (const bad of ["abc", "", "   ", null, true, [], undefined]) {
      const a = assignment(noonIn(3), { gradeWeight: 15 });
      t.mock.method(a, "save", async () => a);
      await assert.rejects(a.setWeight(bad), { status: 400 }, `expected ${JSON.stringify(bad)} to be rejected`);
      assert.equal(a.gradeWeight, 15);
    }
  });
});

describe("Task inheritance", () => {
  test("TA-15 [EC] Assignment and GroupTask are both kinds of Task", () => {
    const a = assignment(noonIn(3));
    const g = new GroupTask({ title: "Slides", dueDate: noonIn(3), userId: 1, groupId: 1 });
    assert.equal(a.kind, "Assignment");
    assert.equal(g.kind, "GroupTask");
    assert.equal(Assignment.baseModelName, Task.modelName);
    assert.equal(GroupTask.baseModelName, Task.modelName);
    assert.equal(typeof g.daysRemaining, "function");
    assert.equal(typeof g.updateStatus, "function");
  });

  test("TA-16 [EC] a group task due tomorrow also reports 1 day", () => {
    inZone("America/New_York", () => {
      const g = new GroupTask({ title: "Slides", dueDate: dateInput(1), userId: 1, groupId: 1 });
      assert.equal(g.daysRemaining(), 1);
    });
  });
});

describe("GroupTask.assignTo", () => {
  const groupTask = (t) => {
    const g = new GroupTask({ title: "Slides", dueDate: noonIn(3), userId: 1, groupId: 4 });
    t.mock.method(g, "save", async () => g);
    return g;
  };

  test("TA-17 [EC] a task can be assigned to a member of the same group", async (t) => {
    const g = groupTask(t);
    t.mock.method(Membership, "findOne", async (q) =>
      q.membershipId === 2 && q.groupId === 4 ? new Membership({ membershipId: 2, userId: 7, groupId: 4 }) : null
    );
    await g.assignTo(2);
    assert.equal(g.assigneeId, 2);
  });

  test("TA-18 [EC] a task cannot be assigned to someone outside the group", async (t) => {
    const g = groupTask(t);
    t.mock.method(Membership, "findOne", async () => null);
    await assert.rejects(g.assignTo(99), { status: 400 });
    assert.equal(g.save.mock.callCount(), 0);
  });
});

describe("Task JSON", () => {
  test("TA-19 [EC] the JSON sent to the client carries daysRemaining and no internal ids", () => {
    const json = JSON.parse(JSON.stringify(assignment(noonIn(2))));
    assert.equal(json.daysRemaining, 2);
    assert.equal(json._id, undefined);
    assert.equal(json.__v, undefined);
  });
});
