/*
 * Unit tests: CalendarService and NotificationService (FR 26, FR 31, FR 32, FR 34).
 *
 * Techniques
 *   EC   equivalence partitioning
 *   BVA  boundary value analysis
 *
 * Assignment.find and Course.find are replaced by stubs. A fresh
 * NotificationService is built for each test so outboxes do not mix.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { CalendarService } from "../src/services/CalendarService.js";
import { NotificationService } from "../src/services/NotificationService.js";
import Assignment from "../src/models/Assignment.js";
import Course from "../src/models/Course.js";

mongoose.set("bufferCommands", false);

const due = new Date(Date.UTC(2026, 11, 4, 23, 59, 0));

function stubCalendar(t, assignments, courses = [{ courseId: 1, code: "SWE6623" }]) {
  const docs = assignments.map(
    (a, i) => new Assignment({ taskId: i + 1, userId: 1, courseId: 1, dueDate: due, estimatedHours: 4, gradeWeight: 10, ...a })
  );
  t.mock.method(Assignment, "find", () => ({ sort: async () => docs }));
  t.mock.method(Course, "find", async () => courses);
}

const calendar = new CalendarService();

describe("CalendarService.exportICalendar", () => {
  test("SV-01 [EC] one assignment gives one event inside a calendar", async (t) => {
    stubCalendar(t, [{ title: "Testing" }]);
    const ics = await calendar.exportICalendar(1);
    const lines = ics.split("\r\n");
    assert.equal(lines[0], "BEGIN:VCALENDAR");
    assert.equal(lines.at(-1), "END:VCALENDAR");
    assert.equal(lines.filter((l) => l === "BEGIN:VEVENT").length, 1);
    assert.ok(!/[^\r]\n/.test(ics), "every line ends with CRLF");
  });

  test("SV-02 [BVA] no open assignments gives an empty calendar", async (t) => {
    stubCalendar(t, []);
    const ics = await calendar.exportICalendar(1);
    assert.ok(ics.startsWith("BEGIN:VCALENDAR"));
    assert.ok(!ics.includes("BEGIN:VEVENT"));
  });

  test("SV-03 [EC] the event ends at the due time and starts one hour before", async (t) => {
    stubCalendar(t, [{ title: "Testing" }]);
    const ics = await calendar.exportICalendar(1);
    assert.ok(ics.includes("DTEND:20261204T235900Z"));
    assert.ok(ics.includes("DTSTART:20261204T225900Z"));
  });

  test("SV-04 [EC] commas, semicolons, backslashes and new lines are escaped", async (t) => {
    stubCalendar(t, [{ title: "Read ch. 1, 2; notes\\draft\nfinal" }]);
    const ics = await calendar.exportICalendar(1);
    assert.ok(ics.includes("Read ch. 1\\, 2\\; notes\\\\draft\\nfinal"));
  });

  test("SV-05 [EC] the course code is shown, or a plain label when the course is gone", async (t) => {
    stubCalendar(t, [{ title: "A" }, { title: "B", courseId: 99 }]);
    const ics = await calendar.exportICalendar(1);
    assert.ok(ics.includes("SUMMARY:SWE6623: A"));
    assert.ok(ics.includes("SUMMARY:Course: B"));
  });

  test("SV-06 [EC] calendar sync reports that it is not available", async () => {
    await assert.rejects(calendar.syncDeadlines(), { status: 501 });
  });
});

describe("NotificationService", () => {
  test("SV-07 [EC] without a mail server, messages are kept and marked undelivered", async (t) => {
    t.mock.method(console, "log", () => {});
    const n = new NotificationService({ smtpHost: "not-configured" });
    const m = await n.sendInvitation({ recipientEmail: "a@b.edu", expiresOn: due, inviteId: 3 });
    assert.equal(n.isConfigured, false);
    assert.equal(m.delivered, false);
    assert.equal(n.outbox.length, 1);
    assert.equal(console.log.mock.callCount(), 1);
  });

  test("SV-08 [EC] with a mail server, messages are marked delivered and not logged", async (t) => {
    t.mock.method(console, "log", () => {});
    const n = new NotificationService({ smtpHost: "smtp.example.edu" });
    const m = await n.sendInvitation({ recipientEmail: "a@b.edu", expiresOn: due, inviteId: 3 });
    assert.equal(m.delivered, true);
    assert.equal(console.log.mock.callCount(), 0);
  });

  test("SV-09 [EC] a reminder names the assignment and the days left", async (t) => {
    t.mock.method(console, "log", () => {});
    const n = new NotificationService({ smtpHost: "not-configured" });
    const a = new Assignment({ taskId: 2, title: "Testing", userId: 1, courseId: 1, dueDate: new Date(Date.now() + 3 * 864e5) });
    const m = await n.sendReminder({ email: "s@b.edu", name: "Sam" }, a);
    assert.equal(m.to, "s@b.edu");
    assert.equal(m.subject, 'Reminder: "Testing" is due in 3 day(s)');
    assert.equal(m.taskId, 2);
  });
});
