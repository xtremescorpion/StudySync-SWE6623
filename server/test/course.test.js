/*
 * Unit tests: Course (FR 06 to FR 09, NFR 11).
 *
 * Techniques
 *   EC   equivalence partitioning
 *
 * Course.findOne and Course.create are replaced by stubs backed by an
 * in-memory list. The findOne stub casts the filter through Mongoose as a real
 * query would (trim, uppercase), then matches fields exactly like the database.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Course from "../src/models/Course.js";
import Task from "../src/models/Task.js";

mongoose.set("bufferCommands", false);

function stubCourses(t) {
  const stored = [];
  const matches = (c, q) => Object.entries(q).every(([k, v]) => c[k] === v);
  t.mock.method(Course, "findOne", async (q) => {
    const filter = Course.find(q).cast(Course);
    return stored.find((c) => matches(c, filter)) || null;
  });
  t.mock.method(Course, "create", async (doc) => {
    const c = new Course({ courseId: stored.length + 1, ...doc });
    t.mock.method(c, "save", async () => c);
    stored.push(c);
    return c;
  });
  return stored;
}

const course = (fields = {}) => ({
  userId: 1,
  code: "SWE6623",
  title: "Software Engineering",
  semester: "Fall 2026",
  ...fields,
});

describe("Course.addCourse", () => {
  test("CO-01 [EC] a valid course is created with its code in capitals", async (t) => {
    stubCourses(t);
    const c = await Course.addCourse(course({ code: "swe6623" }));
    assert.equal(c.code, "SWE6623");
    assert.equal(c.isArchived, false);
  });

  test("CO-02 [EC] a missing code, title or semester is rejected", async (t) => {
    stubCourses(t);
    for (const missing of ["code", "title", "semester"]) {
      await assert.rejects(Course.addCourse(course({ [missing]: "" })), { status: 400 }, missing);
    }
    assert.equal(Course.create.mock.callCount(), 0);
  });

  test("CO-03 [EC] the same code in the same semester is rejected", async (t) => {
    stubCourses(t);
    await Course.addCourse(course());
    await assert.rejects(Course.addCourse(course()), { status: 409 });
    await assert.rejects(Course.addCourse(course({ code: "swe6623" })), { status: 409 });
  });

  test("CO-04 [EC] the same code with surrounding spaces is rejected", async (t) => {
    const stored = stubCourses(t);
    await Course.addCourse(course());
    await assert.rejects(Course.addCourse(course({ code: " SWE6623 " })), { status: 409 });
    await assert.rejects(Course.addCourse(course({ semester: "Fall 2026 " })), { status: 409 });
    assert.equal(stored.length, 1);
  });

  test("CO-05 [EC] the same code in another semester or for another student is accepted", async (t) => {
    const stored = stubCourses(t);
    await Course.addCourse(course());
    await Course.addCourse(course({ semester: "Spring 2027" }));
    await Course.addCourse(course({ userId: 2 }));
    assert.equal(stored.length, 3);
  });
});

describe("Course.editCourse and archiveCourse", () => {
  test("CO-06 [EC] only the fields supplied are changed", async (t) => {
    stubCourses(t);
    await Course.addCourse(course());
    const c = await Course.editCourse(1, 1, { title: "Software Engineering I" });
    assert.equal(c.title, "Software Engineering I");
    assert.equal(c.code, "SWE6623");
    assert.equal(c.semester, "Fall 2026");
  });

  test("CO-07 [EC] another student's course cannot be edited or archived", async (t) => {
    stubCourses(t);
    await Course.addCourse(course());
    assert.equal(await Course.editCourse(1, 2, { title: "x" }), null);
    assert.equal(await Course.archiveCourse(1, 2), null);
  });

  test("CO-08 [EC] editing a course into a code the student already has is rejected", async (t) => {
    stubCourses(t);
    await Course.addCourse(course());
    await Course.addCourse(course({ code: "CS5000", title: "Algorithms" }));
    await assert.rejects(Course.editCourse(2, 1, { code: "swe6623" }), { status: 409 });
  });

  test("CO-09 [EC] editing a course without changing its code is accepted", async (t) => {
    stubCourses(t);
    await Course.addCourse(course());
    const c = await Course.editCourse(1, 1, { code: "SWE6623", title: "SE" });
    assert.equal(c.title, "SE");
  });

  test("CO-10 [EC] a course can be archived and restored", async (t) => {
    stubCourses(t);
    await Course.addCourse(course());
    assert.equal((await Course.archiveCourse(1, 1)).isArchived, true);
    assert.equal((await Course.archiveCourse(1, 1, false)).isArchived, false);
  });
});

describe("Course.deleteCourse", () => {
  test("CO-11 [EC] deleting a course also deletes its assignments", async (t) => {
    stubCourses(t);
    const c = await Course.addCourse(course());
    t.mock.method(c, "deleteOne", async () => ({}));
    t.mock.method(Task, "deleteMany", async () => ({}));
    await Course.deleteCourse(1, 1);
    assert.deepEqual(Task.deleteMany.mock.calls[0].arguments[0], { courseId: 1, kind: "Assignment" });
    assert.equal(c.deleteOne.mock.callCount(), 1);
  });

  test("CO-12 [EC] another student's course cannot be deleted", async (t) => {
    stubCourses(t);
    await Course.addCourse(course());
    t.mock.method(Task, "deleteMany", async () => ({}));
    assert.equal(await Course.deleteCourse(1, 2), null);
    assert.equal(Task.deleteMany.mock.callCount(), 0);
  });
});
