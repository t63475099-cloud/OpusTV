import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import {
  cancelOpenMembership,
  createFamilyGroup,
  disbandFamilyGroup,
  getFamilyOverview,
  inviteMember,
  leaveFamilyGroup,
  removeMember,
  requestJoin,
  respondToInvite,
  respondToJoinRequest,
  type ServiceResult,
} from "@/lib/familyPlan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(result: Extract<ServiceResult<unknown>, { ok: false }>, status = 400) {
  const map: Record<string, number> = {
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    USER_NOT_FOUND: 404,
    NO_GROUP: 404,
    DB: 500,
  };
  const code = result.code || "";
  const http = map[code] || status;
  return NextResponse.json(
    { ok: false, error: result.error, code: result.code || null },
    { status: http }
  );
}

/** GET — tổng quan nhóm + quyền Pro hiệu lực của user đăng nhập. */
export async function GET() {
  try {
    const session = await getSessionUser();
    if (!session?.userId) {
      return NextResponse.json({ ok: false, error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });
    }

    const overview = await getFamilyOverview(session.userId);
    return NextResponse.json({ ok: true, ...overview });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Server error";
    return NextResponse.json({ ok: false, error: msg, code: "DB" }, { status: 500 });
  }
}

type FamilyActionBody = {
  action?: string;
  name?: string;
  maxMembers?: number;
  target?: string;
  owner?: string;
  membershipId?: string;
  targetUserId?: number;
  decision?: string;
};

/**
 * POST — nghiệp vụ Family Plan.
 * body.action:
 *   create_group | disband | invite | respond_invite | request_join |
 *   respond_request | leave | remove_member | cancel
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getSessionUser();
    if (!session?.userId) {
      return NextResponse.json({ ok: false, error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as FamilyActionBody;
    const action = String(body.action || "")
      .trim()
      .toLowerCase();

    if (!action) {
      return NextResponse.json(
        { ok: false, error: "Thiếu action.", code: "VALIDATION" },
        { status: 400 }
      );
    }

    const userId = session.userId;

    if (action === "create_group") {
      const result = await createFamilyGroup(userId, String(body.name || ""), body.maxMembers);
      if (!result.ok) return jsonError(result);
      return NextResponse.json({ ok: true, group: result.data.group });
    }

    if (action === "disband") {
      const result = await disbandFamilyGroup(userId);
      if (!result.ok) return jsonError(result);
      return NextResponse.json({ ok: true, disbanded: true });
    }

    if (action === "invite") {
      const result = await inviteMember(userId, String(body.target || ""));
      if (!result.ok) return jsonError(result);
      return NextResponse.json({ ok: true, membership: result.data.membership });
    }

    if (action === "respond_invite") {
      const decisionRaw = String(body.decision || "").toLowerCase();
      const decision = decisionRaw === "accept" ? "accept" : decisionRaw === "reject" ? "reject" : null;
      if (!decision || !body.membershipId) {
        return NextResponse.json(
          { ok: false, error: "Cần membershipId và decision (accept|reject).", code: "VALIDATION" },
          { status: 400 }
        );
      }
      const result = await respondToInvite(userId, String(body.membershipId), decision);
      if (!result.ok) return jsonError(result);
      return NextResponse.json({ ok: true, membership: result.data.membership });
    }

    if (action === "request_join") {
      const result = await requestJoin(userId, String(body.owner || body.target || ""));
      if (!result.ok) return jsonError(result);
      return NextResponse.json({ ok: true, membership: result.data.membership });
    }

    if (action === "respond_request") {
      const decisionRaw = String(body.decision || "").toLowerCase();
      const decision =
        decisionRaw === "approve" || decisionRaw === "accept"
          ? "approve"
          : decisionRaw === "reject"
            ? "reject"
            : null;
      if (!decision || !body.membershipId) {
        return NextResponse.json(
          { ok: false, error: "Cần membershipId và decision (approve|reject).", code: "VALIDATION" },
          { status: 400 }
        );
      }
      const result = await respondToJoinRequest(userId, String(body.membershipId), decision);
      if (!result.ok) return jsonError(result);
      return NextResponse.json({ ok: true, membership: result.data.membership });
    }

    if (action === "leave") {
      const result = await leaveFamilyGroup(userId);
      if (!result.ok) return jsonError(result);
      return NextResponse.json({ ok: true, left: true });
    }

    if (action === "remove_member") {
      const targetUserId = Number(body.targetUserId);
      if (!Number.isFinite(targetUserId) || targetUserId <= 0) {
        return NextResponse.json(
          { ok: false, error: "Cần targetUserId hợp lệ.", code: "VALIDATION" },
          { status: 400 }
        );
      }
      const result = await removeMember(userId, targetUserId);
      if (!result.ok) return jsonError(result);
      return NextResponse.json({ ok: true, removed: true });
    }

    if (action === "cancel") {
      if (!body.membershipId) {
        return NextResponse.json(
          { ok: false, error: "Cần membershipId.", code: "VALIDATION" },
          { status: 400 }
        );
      }
      const result = await cancelOpenMembership(userId, String(body.membershipId));
      if (!result.ok) return jsonError(result);
      return NextResponse.json({ ok: true, cancelled: true });
    }

    return NextResponse.json(
      { ok: false, error: `Action không hỗ trợ: ${action}`, code: "VALIDATION" },
      { status: 400 }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Server error";
    return NextResponse.json({ ok: false, error: msg, code: "DB" }, { status: 500 });
  }
}
