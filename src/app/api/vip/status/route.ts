import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/lib/neonSql";
import { ensureVipTables } from "@/lib/vipDb";
import { isVipActive } from "@/lib/vipCatalog";
import { hasEffectiveProAccess } from "@/lib/familyPlan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/vip/status?username=
 * hasVip = Pro cá nhân HOẶC Pro kế thừa Gói gia đình (hasEffectiveProAccess).
 */
export async function GET(req: NextRequest) {
  const username = (req.nextUrl.searchParams.get("username") || "").trim().toLowerCase();
  if (!username) {
    return NextResponse.json({
      ok: true,
      hasVip: false,
      isLifetime: false,
      vipExpiresAt: null,
      coins: 0,
      source: "none",
      familyOwnerUsername: null,
    });
  }
  try {
    await ensureVipTables();
    const rows = (await sql`
      SELECT id, coins, vip_expires_at::text, is_lifetime_vip
      FROM users WHERE lower(username) = ${username} LIMIT 1
    `) as Array<Record<string, unknown>>;
    if (!rows[0]) {
      return NextResponse.json({
        ok: true,
        hasVip: false,
        isLifetime: false,
        vipExpiresAt: null,
        coins: 0,
        source: "none",
        familyOwnerUsername: null,
      });
    }
    const r = rows[0];
    const userId = Number(r.id);
    const isLifetime = Boolean(r.is_lifetime_vip);
    const vipExpiresAt = r.vip_expires_at ? String(r.vip_expires_at) : null;
    const coins = Number(r.coins || 0);
    const personalVip = isVipActive({ isLifetime, expiresAtIso: vipExpiresAt });

    let hasVip = personalVip;
    let source: "none" | "personal" | "family" = personalVip ? "personal" : "none";
    let familyOwnerUsername: string | null = null;
    let effectiveLifetime = isLifetime;

    if (Number.isFinite(userId) && userId > 0) {
      try {
        const access = await hasEffectiveProAccess(userId);
        hasVip = Boolean(access.hasPro);
        source = access.source;
        familyOwnerUsername = access.familyOwnerUsername;
        if (access.source === "personal") {
          effectiveLifetime = access.isLifetime;
        }
      } catch {
        hasVip = personalVip;
        source = personalVip ? "personal" : "none";
      }
    }

    return NextResponse.json({
      ok: true,
      hasVip,
      isLifetime: effectiveLifetime,
      vipExpiresAt,
      coins,
      source,
      familyOwnerUsername,
      personalVip,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "DB error";
    return NextResponse.json({ ok: false, error: msg, hasVip: false }, { status: 500 });
  }
}
