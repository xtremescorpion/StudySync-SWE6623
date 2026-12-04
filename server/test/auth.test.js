/*
 * Unit tests: authentication middleware and error handler (FR 04, NFR 05, NFR 06).
 *
 * Techniques
 *   EC   equivalence partitioning
 *   BVA  boundary value analysis
 *
 * The middleware is the module under test; this file is its driver. It builds
 * the req, res and next objects a route would receive, and User.findOne is
 * replaced by a stub.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "unit-test-secret";
const { issueToken, requireAuth, handle, errorHandler } = await import("../src/middleware/auth.js");
const { default: User } = await import("../src/models/User.js");

mongoose.set("bufferCommands", false);

/* A fake response that records what the middleware sent. */
function fakeRes() {
  return {
    statusCode: null,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
}

/* Runs requireAuth once and reports whether it let the request through. */
async function run(authorization) {
  const req = { headers: authorization === undefined ? {} : { authorization } };
  const res = fakeRes();
  let passed = false;
  await requireAuth(req, res, () => {
    passed = true;
  });
  return { passed, status: res.statusCode, req };
}

const account = { userId: 5, email: "student@students.kennesaw.edu" };

function stubUser(t, tokensValidFrom) {
  const u = new User({ ...account, name: "S", passwordHash: "x", tokensValidFrom });
  t.mock.method(User, "findOne", async (q) => (q.userId === account.userId ? u : null));
  return u;
}

describe("requireAuth: rejected requests", () => {
  test("AU-01 [EC] no Authorization header", async () => {
    const r = await run(undefined);
    assert.deepEqual([r.passed, r.status], [false, 401]);
  });

  test("AU-02 [EC] a header without the Bearer scheme", async () => {
    const token = issueToken(account);
    for (const h of [`Token ${token}`, token, "Bearer", ""]) {
      const r = await run(h);
      assert.deepEqual([r.passed, r.status], [false, 401], h.slice(0, 12));
    }
  });

  test("AU-03 [EC] a malformed token", async () => {
    const r = await run("Bearer not.a.token");
    assert.deepEqual([r.passed, r.status], [false, 401]);
  });

  test("AU-04 [EC] a token signed with another secret", async (t) => {
    stubUser(t, new Date(0));
    const forged = jwt.sign(account, "someone-elses-secret");
    const r = await run(`Bearer ${forged}`);
    assert.deepEqual([r.passed, r.status], [false, 401]);
  });

  test("AU-05 [EC] an expired token", async (t) => {
    stubUser(t, new Date(0));
    const old = jwt.sign({ ...account, exp: Math.floor(Date.now() / 1000) - 60 }, "unit-test-secret");
    const r = await run(`Bearer ${old}`);
    assert.deepEqual([r.passed, r.status], [false, 401]);
  });

  test("AU-06 [EC] a valid token for an account that no longer exists", async (t) => {
    stubUser(t, new Date(0));
    const r = await run(`Bearer ${issueToken({ userId: 999, email: "x@y.edu" })}`);
    assert.deepEqual([r.passed, r.status], [false, 401]);
  });
});

describe("requireAuth: tokens and logout", () => {
  test("AU-07 [EC] a token issued just now is accepted and the user is attached", async (t) => {
    stubUser(t, new Date());
    const r = await run(`Bearer ${issueToken(account)}`);
    assert.equal(r.passed, true);
    assert.equal(r.req.user.userId, 5);
  });

  test("AU-08 [BVA] a token from the same second as the account's session start is accepted", async (t) => {
    const token = issueToken(account);
    const iatMs = jwt.decode(token).iat * 1000;
    for (const offset of [0, 500, 999, 1000]) {
      stubUser(t, new Date(iatMs + offset));
      const r = await run(`Bearer ${token}`);
      assert.equal(r.passed, true, `session started ${offset} ms after iat`);
      t.mock.restoreAll();
    }
  });

  test("AU-09 [BVA] a token issued before the last logout is refused", async (t) => {
    const token = issueToken(account);
    const iatMs = jwt.decode(token).iat * 1000;
    for (const offset of [1001, 2000, 60000]) {
      stubUser(t, new Date(iatMs + offset));
      const r = await run(`Bearer ${token}`);
      assert.deepEqual([r.passed, r.status], [false, 401], `logout ${offset} ms after iat`);
      t.mock.restoreAll();
    }
  });
});

describe("errorHandler and handle", () => {
  test("AU-10 [EC] an error carrying a status keeps it", () => {
    const res = fakeRes();
    errorHandler(Object.assign(new Error("Not yours"), { status: 403 }), {}, res, () => {});
    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.body, { error: "Not yours" });
  });

  test("AU-11 [EC] a schema validation error becomes 400 with details", () => {
    const res = fakeRes();
    const err = new mongoose.Error.ValidationError();
    err.addError("email", new mongoose.Error.ValidatorError({ message: "Email address is not valid" }));
    errorHandler(err, {}, res, () => {});
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body.details, ["Email address is not valid"]);
  });

  test("AU-12 [EC] an unexpected error becomes 500 and is logged", (t) => {
    t.mock.method(console, "error", () => {});
    const res = fakeRes();
    errorHandler(new Error("boom"), {}, res, () => {});
    assert.equal(res.statusCode, 500);
    assert.equal(console.error.mock.callCount(), 1);
  });

  test("AU-13 [EC] handle passes a rejected route on to the error handler", async () => {
    const failure = new Error("db down");
    let forwarded = null;
    await handle(async () => {
      throw failure;
    })({}, {}, (e) => {
      forwarded = e;
    });
    assert.equal(forwarded, failure);
  });
});
