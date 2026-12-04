import { NextRequest, NextResponse } from "next/server";
import { safeAuth } from "@/lib/safe-auth";
import { prisma } from "@/lib/prisma";

// GET /api/notifications — Get paginated notifications for the current user
export async function GET(req: NextRequest) {
  try {
    const session = await safeAuth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = req.nextUrl;
    const cursor = searchParams.get("cursor") || undefined;
    const limit = Math.min(
      Math.max(parseInt(searchParams.get("limit") || "20", 10), 1),
      50
    );

    const notifications = await prisma.notification.findMany({
      where: { recipientId: session.user.id },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: { createdAt: "desc" },
      include: {
        actor: {
          select: { id: true, name: true, username: true, avatarUrl: true },
        },
        post: {
          select: { id: true, type: true, caption: true },
        },
      },
    });

    let nextCursor: string | undefined;
    if (notifications.length > limit) {
      const nextItem = notifications.pop();
      nextCursor = nextItem?.id;
    }

    // Older COMMENT notifications were saved without the comment text.
    // Look it up so they show what was said instead of the post caption.
    const missingText = notifications.filter(
      (n) => n.type === "COMMENT" && !n.body && n.actorId && n.postId
    );
    if (missingText.length > 0) {
      const comments = await prisma.comment.findMany({
        where: {
          OR: missingText.map((n) => ({
            authorId: n.actorId as string,
            postId: n.postId as string,
          })),
        },
        select: { text: true, authorId: true, postId: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      });
      for (const n of missingText) {
        // Newest comment by this person on this post made at (or just
        // before) the moment the notification was created.
        const cutoff = n.createdAt.getTime() + 5000;
        const match = comments.find(
          (c) =>
            c.authorId === n.actorId &&
            c.postId === n.postId &&
            c.createdAt.getTime() <= cutoff
        );
        if (match) n.body = match.text.slice(0, 200);
      }
    }

    const unreadCount = await prisma.notification.count({
      where: { recipientId: session.user.id, read: false },
    });

    return NextResponse.json({ notifications, nextCursor, unreadCount });
  } catch (error) {
    console.error("GET /api/notifications error:", error);
    return NextResponse.json(
      { error: "Failed to fetch notifications" },
      { status: 500 }
    );
  }
}

// PATCH /api/notifications — Mark notifications as read
export async function PATCH(req: NextRequest) {
  try {
    const session = await safeAuth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let ids: string[] | undefined;
    const rawBody = await req.text();
    if (rawBody.trim()) {
      const parsed = JSON.parse(rawBody) as { ids?: string[] };
      if (Array.isArray(parsed.ids)) {
        ids = parsed.ids.filter(
          (id): id is string => typeof id === "string" && id.length > 0
        );
      }
    }

    if (ids && ids.length > 0) {
      // Mark specific notifications as read
      await prisma.notification.updateMany({
        where: {
          id: { in: ids },
          recipientId: session.user.id,
        },
        data: { read: true },
      });
    } else {
      // Mark all as read
      await prisma.notification.updateMany({
        where: {
          recipientId: session.user.id,
          read: false,
        },
        data: { read: true },
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("PATCH /api/notifications error:", error);
    return NextResponse.json(
      { error: "Failed to update notifications" },
      { status: 500 }
    );
  }
}
