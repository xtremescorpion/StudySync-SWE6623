/*
 * Unit tests: Membership and Invitation (FR 25, FR 26, FR 27).
 *
 * Techniques
 *   EC   equivalence partitioning
 *   BVA  boundary value analysis
 *   DT   decision table (every combination of the conditions)
 *
 * Membership, Invitation and NotificationService calls that would reach the
 * database or the mail server are replaced by stubs.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Membership from "../src/models/Membership.js";
import Invitation from "../src/models/Invitation.js";
import NotificationService from "../src/services/NotificationService.js";

mongoose.set("bufferCommands", false);

const DAY = 24 * 60 * 60 * 1000;

describe("Membership.hasPermission", () => {
  /* DT: role x action. */
  const table = [
    ["owner", "invite", true],
    ["owner", "remove_member", true],
    ["owner", "assign_task", true],
    ["owner", "edit_group", true],
    ["owner", "delete_group", true],
    ["owner", "view", true],
    ["member", "invite", false],
    ["member", "remove_member", false],
    ["member", "assign_task", true],
    ["member", "edit_group", false],
    ["member", "delete_group", false],
    ["member", "view", true],
  ];

  test("GR-01 [DT] each role is allowed exactly its actions", () => {
    for (const [role, action, expected] of table) {
      const m = new Membership({ userId: 1, groupId: 1, role });
      assert.equal(m.hasPermission(action), expected, `${role} ${action}`);
    }
  });

  test("GR-02 [EC] an unknown action is refused for every role", () => {
    for (const role of ["owner", "member"]) {
      assert.equal(new Membership({ userId: 1, groupId: 1, role }).hasPermission("fly"), false);
    }
  });

  test("GR-03 [EC] a new membership defaults to member", () => {
    assert.equal(new Membership({ userId: 1, groupId: 1 }).role, "member");
  });
});

describe("Invitation.isExpired", () => {
  const invite = (fields) => new Invitation({ groupId: 1, senderId: 1, recipientEmail: "a@b.edu", ...fields });

  test("GR-04 [DT] pending and past its date is expired, every other combination is not", () => {
    const past = new Date(Date.now() - DAY);
    const future = new Date(Date.now() + DAY);
    assert.equal(invite({ status: "pending", expiresOn: past }).isExpired(), true);
    assert.equal(invite({ status: "pending", expiresOn: future }).isExpired(), false);
    for (const status of ["accepted", "declined", "expired"]) {
      assert.equal(invite({ status, expiresOn: past }).isExpired(), false, status);
      assert.equal(invite({ status, expiresOn: future }).isExpired(), false, status);
    }
  });

  test("GR-05 [BVA] one second either side of the expiry moment", () => {
    assert.equal(invite({ expiresOn: new Date(Date.now() + 1000) }).isExpired(), false);
    assert.equal(invite({ expiresOn: new Date(Date.now() - 1000) }).isExpired(), true);
  });

  test("GR-06 [EC] a new invitation is pending and valid for seven days", () => {
    const i = invite({});
    assert.equal(i.status, "pending");
    const days = (i.expiresOn - Date.now()) / DAY;
    assert.ok(days > 6.99 && days <= 7, `valid for ${days} days`);
  });
});

describe("Invitation.send", () => {
  function stubSend(t, { role = "owner", existing = null } = {}) {
    t.mock.method(Membership, "findOne", async () =>
      role ? new Membership({ userId: 1, groupId: 1, role }) : null
    );
    t.mock.method(Invitation, "findOne", async () => existing);
    t.mock.method(Invitation, "create", async (doc) => new Invitation({ inviteId: 1, ...doc }));
    t.mock.method(NotificationService, "sendInvitation", async () => ({}));
  }
  const args = { groupId: 1, senderId: 1, recipientEmail: "classmate@students.kennesaw.edu" };

  test("GR-07 [EC] an owner can invite, and one email is sent", async (t) => {
    stubSend(t);
    const i = await Invitation.send(args);
    assert.equal(i.status, "pending");
    assert.equal(NotificationService.sendInvitation.mock.callCount(), 1);
  });

  test("GR-08 [EC] a member or a non-member cannot invite", async (t) => {
    for (const role of ["member", null]) {
      stubSend(t, { role });
      await assert.rejects(Invitation.send(args), { status: 403 }, String(role));
      t.mock.restoreAll();
    }
  });

  test("GR-09 [EC] a second pending invitation to the same person is rejected", async (t) => {
    const existing = new Invitation({ ...args, expiresOn: new Date(Date.now() + DAY) });
    stubSend(t, { existing });
    await assert.rejects(Invitation.send(args), { status: 409 });
    assert.equal(NotificationService.sendInvitation.mock.callCount(), 0);
  });

  test("GR-10 [EC] a new invitation is allowed once the old one has run out", async (t) => {
    const existing = new Invitation({ ...args, expiresOn: new Date(Date.now() - DAY) });
    stubSend(t, { existing });
    const i = await Invitation.send(args);
    assert.equal(i.status, "pending");
  });

  test("GR-16 [EC] a pending invitation is found when the email has surrounding spaces", async (t) => {
    stubSend(t);
    const existing = new Invitation({ ...args, expiresOn: new Date(Date.now() + DAY) });
    t.mock.method(Invitation, "findOne", async (q) => {
      const filter = Invitation.find(q).cast(Invitation);
      return filter.recipientEmail === existing.recipientEmail ? existing : null;
    });
    await assert.rejects(
      Invitation.send({ ...args, recipientEmail: " Classmate@students.kennesaw.edu " }),
      { status: 409 }
    );
  });
});

describe("Invitation accept, decline and expire", () => {
  function pending(t, expiresOn = new Date(Date.now() + DAY)) {
    const i = new Invitation({ groupId: 4, senderId: 1, recipientEmail: "a@b.edu", expiresOn });
    t.mock.method(i, "save", async () => i);
    t.mock.method(Membership, "findOne", async () => null);
    t.mock.method(Membership, "create", async (doc) => doc);
    return i;
  }

  test("GR-11 [EC] accepting a valid invitation makes the recipient a member", async (t) => {
    const i = pending(t);
    await i.accept(9);
    assert.equal(i.status, "accepted");
    assert.deepEqual(Membership.create.mock.calls[0].arguments[0], { userId: 9, groupId: 4, role: "member" });
  });

  test("GR-12 [EC] accepting an expired invitation fails and marks it expired", async (t) => {
    const i = pending(t, new Date(Date.now() - DAY));
    await assert.rejects(i.accept(9), { status: 410 });
    assert.equal(i.status, "expired");
    assert.equal(Membership.create.mock.callCount(), 0);
  });

  test("GR-13 [EC] an invitation that is no longer pending cannot be answered again", async (t) => {
    for (const status of ["accepted", "declined", "expired"]) {
      const i = pending(t);
      i.status = status;
      await assert.rejects(i.accept(9), { status: 409 }, `accept when ${status}`);
      await assert.rejects(i.decline(), { status: 409 }, `decline when ${status}`);
    }
  });

  test("GR-14 [EC] declining a pending invitation", async (t) => {
    const i = pending(t);
    await i.decline();
    assert.equal(i.status, "declined");
  });

  test("GR-15 [EC] accepting twice into the same group does not add a second membership", async (t) => {
    const i = pending(t);
    t.mock.method(Membership, "findOne", async () => new Membership({ userId: 9, groupId: 4 }));
    await i.accept(9);
    assert.equal(Membership.create.mock.callCount(), 0);
  });
});
