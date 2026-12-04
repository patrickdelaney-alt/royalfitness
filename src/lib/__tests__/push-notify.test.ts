jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    pushDevice: {
      findMany: jest.fn(),
      delete: jest.fn(() => Promise.resolve()),
      update: jest.fn(() => Promise.resolve()),
    },
  },
}));
jest.mock("@/lib/apns", () => ({
  isPushConfigured: jest.fn(() => true),
  sendApns: jest.fn(() => Promise.resolve("sent")),
}));

import { prisma } from "@/lib/prisma";
import { isPushConfigured, sendApns } from "@/lib/apns";
import {
  pushForEvent,
  sendWinbackReminders,
  WINBACK_MESSAGES,
  winbackMessageFor,
} from "@/lib/push-notify";

const db = prisma as unknown as {
  user: { findUnique: jest.Mock };
  pushDevice: { findMany: jest.Mock; delete: jest.Mock; update: jest.Mock };
};
const send = sendApns as jest.Mock;
const configured = isPushConfigured as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  configured.mockReturnValue(true);
  send.mockResolvedValue("sent");
  db.user.findUnique.mockResolvedValue({ username: "dagostino11" });
});

describe("pushForEvent", () => {
  it("sends a comment with the comment text and a link to the post", async () => {
    db.pushDevice.findMany.mockResolvedValue([{ id: "d1", token: "t1" }]);
    await pushForEvent({
      type: "COMMENT",
      recipientId: "u1",
      actorId: "u2",
      postId: "p1",
      commentText: "Goated with the goat sauce",
    });
    expect(send).toHaveBeenCalledWith("t1", {
      title: "dagostino11 commented",
      body: "“Goated with the goat sauce”",
      url: "/posts/p1",
    });
  });

  it("sends follows with a link to the follower's profile", async () => {
    db.pushDevice.findMany.mockResolvedValue([{ id: "d1", token: "t1" }]);
    await pushForEvent({ type: "FOLLOW", recipientId: "u1", actorId: "u2" });
    expect(send).toHaveBeenCalledWith("t1", {
      body: "dagostino11 started following you.",
      url: "/profile/dagostino11",
    });
  });

  it("sends royalties with the stored copy", async () => {
    db.pushDevice.findMany.mockResolvedValue([{ id: "d1", token: "t1" }]);
    await pushForEvent({
      type: "REFERRAL_PURCHASE",
      recipientId: "u1",
      body: "Someone used your AG1 link.",
    });
    expect(send).toHaveBeenCalledWith("t1", {
      title: "Royalties",
      body: "Someone used your AG1 link.",
      url: "/notifications",
    });
  });

  it("forgets phones Apple says are no longer valid", async () => {
    db.pushDevice.findMany.mockResolvedValue([{ id: "d1", token: "t1" }]);
    send.mockResolvedValue("invalid-token");
    await pushForEvent({ type: "FOLLOW", recipientId: "u1", actorId: "u2" });
    expect(db.pushDevice.delete).toHaveBeenCalledWith({ where: { id: "d1" } });
  });

  it("does nothing until push is configured", async () => {
    configured.mockReturnValue(false);
    await pushForEvent({ type: "FOLLOW", recipientId: "u1", actorId: "u2" });
    expect(db.pushDevice.findMany).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("never throws, even if the database fails", async () => {
    db.user.findUnique.mockRejectedValue(new Error("db down"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      pushForEvent({ type: "FOLLOW", recipientId: "u1", actorId: "u2" })
    ).resolves.toBeUndefined();
    spy.mockRestore();
  });
});

describe("sendWinbackReminders", () => {
  const now = new Date("2026-12-10T22:00:00Z");

  it("reminds quiet phones once and records when", async () => {
    db.pushDevice.findMany
      .mockResolvedValueOnce([{ id: "d1", token: "t1", userId: "u1" }]) // candidates
      .mockResolvedValueOnce([]); // none active elsewhere
    const sent = await sendWinbackReminders(now);
    expect(sent).toBe(1);
    const [, message] = send.mock.calls[0];
    expect(WINBACK_MESSAGES).toContain(message.body);
    expect(message.url).toBe("/feed");
    expect(db.pushDevice.update).toHaveBeenCalledWith({
      where: { id: "d1" },
      data: { lastWinbackAt: now },
    });
  });

  it("only targets phones quiet 7–90 days and not reminded in 14 days", async () => {
    db.pushDevice.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await sendWinbackReminders(now);
    const where = db.pushDevice.findMany.mock.calls[0][0].where;
    const day = 24 * 60 * 60 * 1000;
    expect(where.lastSeenAt.lt).toEqual(new Date(now.getTime() - 7 * day));
    expect(where.lastSeenAt.gte).toEqual(new Date(now.getTime() - 90 * day));
    expect(where.OR).toEqual([
      { lastWinbackAt: null },
      { lastWinbackAt: { lt: new Date(now.getTime() - 14 * day) } },
    ]);
  });

  it("skips people who are active on another phone", async () => {
    db.pushDevice.findMany
      .mockResolvedValueOnce([{ id: "d1", token: "t1", userId: "u1" }])
      .mockResolvedValueOnce([{ userId: "u1" }]);
    const sent = await sendWinbackReminders(now);
    expect(sent).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("picks a message from the approved list", () => {
    expect(WINBACK_MESSAGES).toContain(winbackMessageFor("anything"));
  });
});
