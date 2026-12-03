/*
 * Unit tests: PriorityEngine (FR 21, FR 22, FR 23).
 *
 * Techniques
 *   EC   equivalence partitioning
 *   BVA  boundary value analysis
 *   DC   decision coverage (both outcomes of each condition)
 *
 * Assignment.findOne is replaced by a stub, so no database is needed.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { PriorityEngine } from "../src/services/PriorityEngine.js";
import Assignment from "../src/models/Assignment.js";

mongoose.set("bufferCommands", false);

const DAY = 24 * 60 * 60 * 1000;
const inDays = (n) => new Date(Date.now() + n * DAY);
const FAR = 10000; // a due date so distant its urgency is close to zero

const engine = new PriorityEngine();

/* Isolates one input: score contributed by grade or effort alone. */
const scoreOf = (fields) =>
  engine.computeScore({ dueDate: inDays(FAR), gradeWeight: 0, estimatedHours: 0, ...fields });
const baseline = scoreOf({});

describe("PriorityEngine.computeScore", () => {
  test("PE-01 [EC] a typical assignment scores between 0 and 100", () => {
    const s = engine.computeScore({ dueDate: inDays(7), gradeWeight: 20, estimatedHours: 6 });
    assert.ok(s >= 0 && s <= 100, `score ${s}`);
  });

  test("PE-02 [BVA] urgency is at its maximum when overdue, due today or due tomorrow", () => {
    const urgencyOnly = (d) =>
      engine.computeScore({ dueDate: d, gradeWeight: 0, estimatedHours: 0 });
    assert.equal(urgencyOnly(inDays(-3)), 50);
    assert.equal(urgencyOnly(inDays(0)), 50);
    assert.equal(urgencyOnly(inDays(1)), 50);
  });

  test("PE-03 [BVA] urgency starts falling one day past the boundary", () => {
    const urgencyOnly = (d) =>
      engine.computeScore({ dueDate: d, gradeWeight: 0, estimatedHours: 0 });
    assert.equal(urgencyOnly(inDays(2)), 46.67); // 0.5 x 14/15
    assert.equal(urgencyOnly(inDays(15)), 25); // 0.5 x 14/28
  });

  test("PE-04 [EC] grade weight contributes 0.3 points per percent", () => {
    assert.equal(Number((scoreOf({ gradeWeight: 0 }) - baseline).toFixed(2)), 0);
    assert.equal(Number((scoreOf({ gradeWeight: 50 }) - baseline).toFixed(2)), 15);
    assert.equal(Number((scoreOf({ gradeWeight: 100 }) - baseline).toFixed(2)), 30);
  });

  test("PE-05 [BVA] grade weight above 100 is capped", () => {
    assert.equal(scoreOf({ gradeWeight: 150 }), scoreOf({ gradeWeight: 100 }));
  });

  test("PE-06 [BVA] effort is capped at 20 hours", () => {
    assert.equal(Number((scoreOf({ estimatedHours: 19 }) - baseline).toFixed(2)), 19);
    assert.equal(Number((scoreOf({ estimatedHours: 20 }) - baseline).toFixed(2)), 20);
    assert.equal(scoreOf({ estimatedHours: 21 }), scoreOf({ estimatedHours: 20 }));
  });

  test("PE-07 [EC] missing grade weight and effort are treated as zero", () => {
    const s = engine.computeScore({ dueDate: inDays(FAR) });
    assert.ok(Number.isFinite(s));
    assert.equal(s, baseline);
  });

  test("PE-08 [EC] the weights are configurable attributes", () => {
    const gradeOnly = new PriorityEngine({ deadlineWeight: 0, gradeWeight: 1, effortWeight: 0 });
    assert.equal(
      gradeOnly.computeScore({ dueDate: inDays(1), gradeWeight: 40, estimatedHours: 10 }),
      40
    );
  });
});

describe("PriorityEngine.rankTasks", () => {
  const task = (t, fields) => {
    const a = { dueDate: inDays(10), gradeWeight: 10, estimatedHours: 2, ...fields };
    a.save = t.mock.fn(async () => a);
    return a;
  };

  test("PE-09 [DC] unpinned tasks are scored and saved once each", async (t) => {
    const a = task(t, { taskId: 1 });
    const b = task(t, { taskId: 2 });
    await engine.rankTasks([a, b]);
    assert.equal(a.save.mock.callCount(), 1);
    assert.equal(b.save.mock.callCount(), 1);
    assert.equal(a.priorityScore, engine.computeScore(a));
  });

  test("PE-10 [DC] a pinned task keeps its score and is not saved", async (t) => {
    const pinned = task(t, { taskId: 1, priorityOverridden: true, priorityScore: 99 });
    await engine.rankTasks([pinned]);
    assert.equal(pinned.priorityScore, 99);
    assert.equal(pinned.save.mock.callCount(), 0);
  });

  test("PE-11 [EC] the most pressing task comes first", async (t) => {
    const later = task(t, { taskId: 1, dueDate: inDays(25) });
    const sooner = task(t, { taskId: 2, dueDate: inDays(1) });
    const ranked = await engine.rankTasks([later, sooner]);
    assert.deepEqual(ranked.map((x) => x.taskId), [2, 1]);
  });

  test("PE-12 [DC] a manual override outranks a higher computed score", async (t) => {
    const urgent = task(t, { taskId: 1, dueDate: inDays(0), gradeWeight: 40 });
    const pinned = task(t, { taskId: 2, priorityOverridden: true, priorityScore: 100 });
    const ranked = await engine.rankTasks([urgent, pinned]);
    assert.equal(ranked[0].taskId, 2);
  });

  test("PE-13 [DC] equal scores are broken by the earlier due date", async (t) => {
    const a = task(t, { taskId: 1, priorityOverridden: true, priorityScore: 40, dueDate: inDays(9) });
    const b = task(t, { taskId: 2, priorityOverridden: true, priorityScore: 40, dueDate: inDays(3) });
    const ranked = await engine.rankTasks([a, b]);
    assert.deepEqual(ranked.map((x) => x.taskId), [2, 1]);
  });

  test("PE-14 [EC] an empty list returns an empty list", async () => {
    assert.deepEqual(await engine.rankTasks([]), []);
  });

  test("PE-15 [EC] the input array is not reordered", async (t) => {
    const later = task(t, { taskId: 1, dueDate: inDays(25) });
    const sooner = task(t, { taskId: 2, dueDate: inDays(1) });
    const input = [later, sooner];
    await engine.rankTasks(input);
    assert.deepEqual(input.map((x) => x.taskId), [1, 2]);
  });
});

describe("PriorityEngine.overrideScore", () => {
  /* Stub: Assignment.findOne returns one saved assignment, or null for an unknown id. */
  const stubAssignment = (t) => {
    const doc = new Assignment({ taskId: 7, title: "Essay", dueDate: inDays(5), userId: 1, courseId: 1 });
    t.mock.method(doc, "save", async () => doc);
    t.mock.method(Assignment, "findOne", async (q) => (q.taskId === 7 ? doc : null));
    return doc;
  };

  test("PE-16 [BVA] 0 and 100 are accepted", async (t) => {
    const doc = stubAssignment(t);
    assert.equal((await engine.overrideScore(7, 0)).priorityScore, 0);
    assert.equal((await engine.overrideScore(7, 100)).priorityScore, 100);
    assert.equal(doc.save.mock.callCount(), 2);
  });

  test("PE-17 [BVA] -1 and 101 are rejected", async (t) => {
    stubAssignment(t);
    await assert.rejects(engine.overrideScore(7, -1), { status: 400 });
    await assert.rejects(engine.overrideScore(7, 101), { status: 400 });
  });

  test("PE-18 [EC] non-numeric values are rejected", async (t) => {
    stubAssignment(t);
    for (const bad of ["abc", "", "   ", null, true, [], undefined, NaN]) {
      await assert.rejects(
        engine.overrideScore(7, bad),
        { status: 400 },
        `expected ${JSON.stringify(bad)} to be rejected`
      );
    }
  });

  test("PE-19 [EC] a numeric string is accepted", async (t) => {
    stubAssignment(t);
    assert.equal((await engine.overrideScore(7, "75")).priorityScore, 75);
  });

  test("PE-20 [DC] the override flag is set so later ranking leaves it alone", async (t) => {
    stubAssignment(t);
    assert.equal((await engine.overrideScore(7, 60)).priorityOverridden, true);
  });

  test("PE-21 [DC] an unknown assignment returns null", async (t) => {
    stubAssignment(t);
    assert.equal(await engine.overrideScore(999, 50), null);
  });

  test("PE-22 [DC] clearing the override recomputes the score", async (t) => {
    const doc = stubAssignment(t);
    doc.priorityOverridden = true;
    doc.priorityScore = 99;
    const cleared = await engine.clearOverride(7);
    assert.equal(cleared.priorityOverridden, false);
    assert.equal(cleared.priorityScore, engine.computeScore(doc));
  });
});
