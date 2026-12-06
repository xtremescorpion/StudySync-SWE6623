/*
 * Unit tests: duplicate assignment validation (FR 11).
 *
 * Techniques:
 * EC  - Equivalence partitioning
 * BVA - Boundary value analysis
 *
 * The Express application is tested through HTTP requests.
 * Database operations are replaced with stubs.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

process.env.JWT_SECRET = "unit-test-secret";

const { default: app } = await import("../src/index.js");
const { issueToken } = await import("../src/middleware/auth.js");
const { default: User } = await import("../src/models/User.js");
const { default: Course } = await import("../src/models/Course.js");
const { default: Assignment } = await import("../src/models/Assignment.js");

mongoose.set("bufferCommands", false);

const account = {
  userId: 5,
  email: "student@students.kennesaw.edu",
};

async function setup(t, {
  userId = account.userId,
  courseId = 10,
  existingAssignments = [],
} = {}) {
  const user = new User({
    ...account,
    userId,
    name: "Test Student",
    passwordHash: "test",
    tokensValidFrom: new Date(0),
  });

  t.mock.method(User, "findOne", async () => user);

  t.mock.method(Course, "findOne", async (query) => {
    if (query.userId === userId && query.courseId === courseId) {
      return { courseId };
    }
    return null;
  });

  t.mock.method(Assignment, "find", async () => existingAssignments);

  const created = [];
  t.mock.method(Assignment, "create", async (data) => {
    const assignment = {
      ...data,
      taskId: created.length + 1,
      dueDate: new Date(data.dueDate),
      save: async () => {},
    };
    created.push(assignment);
    return assignment;
  });

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));

  t.after(async () => {
    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  async function post(body) {
    const token = issueToken({ ...account, userId });
    return fetch(`http://127.0.0.1:${server.address().port}/api/assignments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  }

  return { post, created };
}

const assignment = {
  courseId: 10,
  title: "Database Project",
  dueDate: "2026-12-15",
  estimatedHours: 5,
  gradeWeight: 20,
};

describe("POST /api/assignments: duplicate validation", () => {
  test("AS-01 [EC] rejects an exact duplicate with HTTP 409", async (t) => {
    const existing = {
      title: "Database Project",
      dueDate: new Date(2026, 11, 15, 12),
    };

    const { post, created } = await setup(t, {
      existingAssignments: [existing],
    });

    const response = await post(assignment);
    const body = await response.json();

    assert.equal(response.status, 409);
    assert.equal(body.code, "DUPLICATE_ASSIGNMENT");
    assert.equal(created.length, 0);
  });

  test("AS-02 [EC] allows the same title and course with a different due date", async (t) => {
    const { post, created } = await setup(t);

    const response = await post({
      ...assignment,
      dueDate: "2026-12-22",
    });

    assert.equal(response.status, 201);
    assert.equal(created.length, 1);
  });

  test("AS-03 [EC] allows the same title and date in a different course", async (t) => {
    const { post, created } = await setup(t, { courseId: 20 });

    const response = await post({
      ...assignment,
      courseId: 20,
    });

    assert.equal(response.status, 201);
    assert.equal(created.length, 1);
  });

  test("AS-04 [EC] allows the same assignment for a different student", async (t) => {
    const { post, created } = await setup(t, { userId: 9 });

    const response = await post(assignment);

    assert.equal(response.status, 201);
    assert.equal(created.length, 1);
  });

  test("AS-05 [EC] detects duplicates regardless of title case and surrounding spaces", async (t) => {
    const existing = {
      title: "Database Project",
      dueDate: new Date(2026, 11, 15, 12),
    };

    const { post, created } = await setup(t, {
      existingAssignments: [existing],
    });

    const response = await post({
      ...assignment,
      title: "  DATABASE PROJECT  ",
    });

    assert.equal(response.status, 409);
    assert.equal(created.length, 0);
  });

  test("AS-06 [EC] rejects an invalid calendar date with HTTP 400", async (t) => {
    const { post, created } = await setup(t);

    const response = await post({
      ...assignment,
      dueDate: "2026-02-30",
    });

    assert.equal(response.status, 400);
    assert.equal(created.length, 0);
  });

  test("AS-07 [EC] rejects a title containing only spaces", async (t) => {
    const { post, created } = await setup(t);

    const response = await post({
      ...assignment,
      title: "   ",
    });

    assert.equal(response.status, 400);
    assert.equal(created.length, 0);
  });
});

test("AS-08 [EC] accepts an ISO timestamp as a due date", async (t) => {
    const { post, created } = await setup(t);

    const response = await post({
      ...assignment,
      dueDate: "2026-12-15T15:00:00.000Z",
    });

    assert.equal(response.status, 201);
    assert.equal(created.length, 1);
  });

  test("AS-09 [EC] rejects a duplicate when the existing date and new timestamp fall on the same UTC day", async (t) => {
    const existing = {
      title: "Database Project",
      dueDate: new Date("2026-12-15T10:00:00.000Z"),
    };

    const { post, created } = await setup(t, {
      existingAssignments: [existing],
    });

    const response = await post({
      ...assignment,
      dueDate: "2026-12-15T15:00:00.000Z",
    });

    assert.equal(response.status, 409);
    assert.equal(created.length, 0);
  });

  test("AS-10 [BVA] accepts a date-only due date", async (t) => {
    const { post, created } = await setup(t);

    const response = await post({
      ...assignment,
      dueDate: "2026-12-15",
    });

    assert.equal(response.status, 201);
    assert.equal(created.length, 1);
  });

  test("AS-11 [EC] rejects an invalid ISO timestamp with HTTP 400", async (t) => {
    const { post, created } = await setup(t);

    const response = await post({
      ...assignment,
      dueDate: "2026-12-15T25:00:00.000Z",
    });

    assert.equal(response.status, 400);
    assert.equal(created.length, 0);
  });

test("AS-12 [EC] rejects a date-only duplicate when the server runs in Eastern time", async (t) => {
  const savedTZ = process.env.TZ;
  process.env.TZ = "America/New_York";
  t.after(() => {
    if (savedTZ === undefined) delete process.env.TZ;
    else process.env.TZ = savedTZ;
  });

  const { parseDueDate } = await import("../src/models/Task.js");
  const existing = {
    title: "Database Project",
    dueDate: parseDueDate("2026-12-15"),
  };

  const { post, created } = await setup(t, {
    existingAssignments: [existing],
  });

  /* Apply the dueDate range of the query, as MongoDB would. */
  Assignment.find.mock.mockImplementation(async (query) =>
    [existing].filter(
      (a) => a.dueDate >= query.dueDate.$gte && a.dueDate <= query.dueDate.$lte
    )
  );

  const response = await post(assignment);

  assert.equal(response.status, 409);
  assert.equal(created.length, 0);
});
