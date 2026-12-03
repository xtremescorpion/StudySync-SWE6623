/*
 * Unit tests: User (FR 01 to FR 05, NFR 04).
 *
 * Techniques
 *   EC   equivalence partitioning
 *   BVA  boundary value analysis
 *
 * User.findOne and User.create are replaced by stubs backed by an in-memory
 * list. Before matching, the findOne stub casts the filter through Mongoose
 * exactly as a real query would, which applies the schema's trim and lowercase
 * rules to the email. The match itself is exact, like the database.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import User from "../src/models/User.js";

mongoose.set("bufferCommands", false);

const PASSWORD = "password123";

/* Stubs the data layer. Documents go through the schema, so trim and lowercase apply on create. */
function stubUsers(t) {
  const stored = [];
  t.mock.method(User, "findOne", async (q) => {
    const filter = User.find(q).cast(User);
    return stored.find((u) => u.email === filter.email) || null;
  });
  t.mock.method(User, "create", async (doc) => {
    const u = new User({ userId: stored.length + 1, ...doc });
    t.mock.method(u, "save", async () => u);
    stored.push(u);
    return u;
  });
  return stored;
}

const student = (fields = {}) => ({
  name: "Test Student",
  email: "student@students.kennesaw.edu",
  password: PASSWORD,
  ...fields,
});

describe("User.register", () => {
  test("US-01 [EC] a valid registration stores a salted hash, not the password", async (t) => {
    stubUsers(t);
    const u = await User.register(student());
    assert.notEqual(u.passwordHash, PASSWORD);
    assert.ok(await bcrypt.compare(PASSWORD, u.passwordHash));
  });

  test("US-02 [EC] a missing name, email or password is rejected", async (t) => {
    stubUsers(t);
    for (const missing of ["name", "email", "password"]) {
      await assert.rejects(User.register(student({ [missing]: "" })), { status: 400 }, missing);
    }
    assert.equal(User.create.mock.callCount(), 0);
  });

  test("US-03 [BVA] a 7 character password is rejected, 8 is accepted", async (t) => {
    stubUsers(t);
    await assert.rejects(User.register(student({ password: "1234567" })), { status: 400 });
    const u = await User.register(student({ password: "12345678" }));
    assert.ok(u.passwordHash);
  });

  test("US-04 [EC] the same email twice is rejected", async (t) => {
    stubUsers(t);
    await User.register(student());
    await assert.rejects(User.register(student()), { status: 409 });
  });

  test("US-05 [EC] the same email in different letter case is rejected", async (t) => {
    stubUsers(t);
    await User.register(student());
    await assert.rejects(User.register(student({ email: "Student@Students.Kennesaw.EDU" })), { status: 409 });
  });

  test("US-06 [EC] the same email with surrounding spaces is rejected", async (t) => {
    const stored = stubUsers(t);
    await User.register(student());
    await assert.rejects(User.register(student({ email: "  student@students.kennesaw.edu " })), { status: 409 });
    assert.equal(stored.length, 1);
  });
});

describe("User.login", () => {
  test("US-07 [EC] the correct password signs in", async (t) => {
    stubUsers(t);
    await User.register(student());
    const u = await User.login("student@students.kennesaw.edu", PASSWORD);
    assert.equal(u?.email, "student@students.kennesaw.edu");
  });

  test("US-08 [EC] a wrong password, unknown email or missing values return null", async (t) => {
    stubUsers(t);
    await User.register(student());
    assert.equal(await User.login("student@students.kennesaw.edu", "wrongpass"), null);
    assert.equal(await User.login("nobody@students.kennesaw.edu", PASSWORD), null);
    assert.equal(await User.login(undefined, undefined), null);
    assert.equal(await User.login("student@students.kennesaw.edu", undefined), null);
  });

  test("US-09 [EC] the email is matched regardless of letter case", async (t) => {
    stubUsers(t);
    await User.register(student());
    assert.ok(await User.login("STUDENT@students.kennesaw.edu", PASSWORD));
  });

  test("US-10 [EC] the email is matched regardless of surrounding spaces", async (t) => {
    stubUsers(t);
    await User.register(student());
    assert.ok(await User.login(" student@students.kennesaw.edu ", PASSWORD));
  });
});

describe("User.resetPassword and logout", () => {
  test("US-11 [BVA] a 7 character new password is rejected", async (t) => {
    stubUsers(t);
    await User.register(student());
    await assert.rejects(User.resetPassword("student@students.kennesaw.edu", "1234567"), { status: 400 });
  });

  test("US-12 [EC] a reset replaces the hash and ends older sessions", async (t) => {
    stubUsers(t);
    const u = await User.register(student());
    const before = u.tokensValidFrom.getTime();
    await new Promise((r) => setTimeout(r, 5));
    await User.resetPassword("student@students.kennesaw.edu", "newpassword1");
    assert.ok(await bcrypt.compare("newpassword1", u.passwordHash));
    assert.ok(u.tokensValidFrom.getTime() > before);
  });

  test("US-13 [EC] a reset for an unknown email returns null", async (t) => {
    stubUsers(t);
    assert.equal(await User.resetPassword("nobody@students.kennesaw.edu", "newpassword1"), null);
  });

  test("US-14 [EC] a reset matches the email regardless of surrounding spaces", async (t) => {
    stubUsers(t);
    await User.register(student());
    assert.ok(await User.resetPassword(" student@students.kennesaw.edu", "newpassword1"));
  });

  test("US-15 [EC] logout moves the session start forward", async (t) => {
    stubUsers(t);
    const u = await User.register(student());
    const before = u.tokensValidFrom.getTime();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(await u.logout(), true);
    assert.ok(u.tokensValidFrom.getTime() > before);
  });

  test("US-16 [EC] a profile update changes only the fields supplied", async (t) => {
    stubUsers(t);
    const u = await User.register(student());
    await u.updateProfile({ timeZone: "America/Chicago" });
    assert.equal(u.timeZone, "America/Chicago");
    assert.equal(u.name, "Test Student");
  });

  test("US-17 [EC] the password hash never leaves the server", async (t) => {
    stubUsers(t);
    const json = JSON.parse(JSON.stringify(await User.register(student())));
    assert.equal(json.passwordHash, undefined);
    assert.equal(json.tokensValidFrom, undefined);
    assert.equal(json.email, "student@students.kennesaw.edu");
  });
});
