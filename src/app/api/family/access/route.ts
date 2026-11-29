import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { hasEffectiveProAccess } from "@/lib/familyPlan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/family/access
 * Quyền Pro hiệu lực của user đăng nhập (personal | family | none).
 * Query tùy chọn ?userId= chỉ dùng khi caller là chính user đó (không escalate).
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getSessionUser();
    if (!session?.userId) {
      return NextResponse.json({ ok: false, error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });
    }

    let userId = session.userId;
    const q = req.nextUrl.searchParams.get("userId");
    if (q) {
      const requested = Number(q);
      if (!Number.isFinite(requested) || requested !== session.userId) {
        return NextResponse.json(
          { ok: false, error: "Không được xem quyền Pro của user khác.", code: "FORBIDDEN" },
          { status: 403 }
        );
      }
      userId = requested;
    }

    const access = await hasEffectiveProAccess(userId);
    return NextResponse.json({ ok: true, access });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Server error";
    return NextResponse.json({ ok: false, error: msg, code: "DB" }, { status: 500 });
  }
}
