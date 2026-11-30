/**
 * Family Plan / Shared Entitlement — server service (Bước 2).
 * Schema + rules: max_members default 20, no slot hold on invite/request, 24h re-invite cooldown.
 */

import { sql } from "@/lib/neonSql";
import { isVipActive } from "@/lib/vipCatalog";

export const FAMILY_DEFAULT_MAX_MEMBERS = 20;
export const FAMILY_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const FAMILY_REINVITE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** Ngưỡng nhận diện gói dài (6 tháng) lúc kích hoạt — không dùng để chặn giữa kỳ. */
export const FAMILY_OWNER_MIN_REMAINING_SEC = 180 * 24 * 60 * 60; // 6 tháng
/** Sai số đồng hồ / stacking: coi như vừa kích hoạt 6M nếu còn ≥ 177 ngày. */
export const FAMILY_OWNER_ACTIVATE_DETECT_SEC = 177 * 24 * 60 * 60;
export const FAMILY_OWNER_ELIGIBLE_TIERS = [
  "6M",
  "1Y",
  "3Y",
  "10Y",
  "LIFETIME",
  "LIFE",
] as const;

export function isFamilyEligibleTierCode(code: string | null | undefined): boolean {
  if (!code) return false;
  const c = String(code).trim().toUpperCase();
  return (FAMILY_OWNER_ELIGIBLE_TIERS as readonly string[]).includes(c);
}

export type FamilyGroupStatus = "ACTIVE" | "SUSPENDED" | "DISBANDED";
export type FamilyMemberRole = "OWNER" | "MEMBER";
export type FamilyMemberStatus =
  | "INVITED"
  | "PENDING_APPROVAL"
  | "ACTIVE"
  | "LEFT"
  | "REMOVED"
  | "REJECTED"
  | "EXPIRED"
  | "CANCELLED";
export type FamilyDirection = "OWNER_INVITE" | "MEMBER_REQUEST";

export type ProAccessSource = "none" | "personal" | "family";

export type EffectiveProAccess = {
  hasPro: boolean;
  source: ProAccessSource;
  isLifetime: boolean;
  personalExpiresAt: string | null;
  familyGroupId: string | null;
  familyOwnerUserId: number | null;
  familyOwnerUsername: string | null;
  ownerHasPro: boolean;
};

export type FamilyGroupRow = {
  id: string;
  ownerUserId: number;
  name: string;
  maxMembers: number;
  status: FamilyGroupStatus;
  createdAt: string;
  updatedAt: string;
  disbandedAt: string | null;
};

export type FamilyMembershipRow = {
  id: string;
  groupId: string;
  userId: number;
  role: FamilyMemberRole;
  status: FamilyMemberStatus;
  invitedByUserId: number | null;
  direction: FamilyDirection;
  createdAt: string;
  respondedAt: string | null;
  expiresAt: string | null;
  note: string | null;
  username?: string | null;
  uid?: string | null;
};

export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };

type SqlRow = Record<string, unknown>;

let tablesReady = false;

function asString(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function asStringOrNull(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  const s = String(v);
  return s.length ? s : null;
}

function asInt(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function mapGroup(r: SqlRow): FamilyGroupRow {
  return {
    id: asString(r.id),
    ownerUserId: asInt(r.owner_user_id),
    name: asString(r.name),
    maxMembers: asInt(r.max_members, FAMILY_DEFAULT_MAX_MEMBERS),
    status: asString(r.status) as FamilyGroupStatus,
    createdAt: asString(r.created_at),
    updatedAt: asString(r.updated_at),
    disbandedAt: asStringOrNull(r.disbanded_at),
  };
}

function mapMembership(r: SqlRow): FamilyMembershipRow {
  return {
    id: asString(r.id),
    groupId: asString(r.group_id),
    userId: asInt(r.user_id),
    role: asString(r.role) as FamilyMemberRole,
    status: asString(r.status) as FamilyMemberStatus,
    invitedByUserId: r.invited_by_user_id == null ? null : asInt(r.invited_by_user_id),
    direction: asString(r.direction) as FamilyDirection,
    createdAt: asString(r.created_at),
    respondedAt: asStringOrNull(r.responded_at),
    expiresAt: asStringOrNull(r.expires_at),
    note: asStringOrNull(r.note),
    username: r.username != null ? asString(r.username) : null,
    uid: r.uid != null ? asString(r.uid) : null,
  };
}

/** Tạo bảng + index partial (idempotent). */
export async function ensureFamilyTables(): Promise<void> {
  if (tablesReady) return;

  await sql`
    CREATE TABLE IF NOT EXISTS family_groups (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_user_id INT NOT NULL,
      name TEXT NOT NULL,
      max_members INT NOT NULL DEFAULT 20,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      disbanded_at TIMESTAMPTZ,
      CONSTRAINT family_groups_max_members_chk CHECK (max_members >= 1 AND max_members <= 20),
      CONSTRAINT family_groups_status_chk CHECK (status IN ('ACTIVE', 'SUSPENDED', 'DISBANDED'))
    )
  `;

  await sql`CREATE UNIQUE INDEX IF NOT EXISTS family_groups_owner_uidx ON family_groups (owner_user_id)`;
  await sql`CREATE INDEX IF NOT EXISTS family_groups_status_idx ON family_groups (status)`;

  await sql`
    CREATE TABLE IF NOT EXISTS family_memberships (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      group_id UUID NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
      user_id INT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      invited_by_user_id INT,
      direction TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      responded_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ,
      note TEXT,
      CONSTRAINT family_memberships_role_chk CHECK (role IN ('OWNER', 'MEMBER')),
      CONSTRAINT family_memberships_status_chk CHECK (
        status IN (
          'INVITED', 'PENDING_APPROVAL', 'ACTIVE',
          'LEFT', 'REMOVED', 'REJECTED', 'EXPIRED', 'CANCELLED'
        )
      ),
      CONSTRAINT family_memberships_direction_chk CHECK (
        direction IN ('OWNER_INVITE', 'MEMBER_REQUEST')
      )
    )
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS family_memberships_one_active_uidx
    ON family_memberships (user_id)
    WHERE status = 'ACTIVE'
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS family_memberships_open_pair_uidx
    ON family_memberships (group_id, user_id)
    WHERE status IN ('INVITED', 'PENDING_APPROVAL')
  `;

  await sql`CREATE INDEX IF NOT EXISTS family_memberships_group_status_idx ON family_memberships (group_id, status)`;
  await sql`CREATE INDEX IF NOT EXISTS family_memberships_user_status_idx ON family_memberships (user_id, status)`;
  await sql`CREATE INDEX IF NOT EXISTS family_memberships_expires_idx ON family_memberships (status, expires_at)`;

  await sql`
    CREATE TABLE IF NOT EXISTS family_audit_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      group_id UUID,
      actor_user_id INT,
      action TEXT NOT NULL,
      target_user_id INT,
      meta JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS family_audit_group_idx ON family_audit_logs (group_id, created_at DESC)`;

  try {
    await sql`
      UPDATE family_groups
      SET max_members = 20
      WHERE max_members < 20 AND status = 'ACTIVE'
    `;
  } catch {
    /* ignore */
  }

  tablesReady = true;
}


async function writeAudit(
  groupId: string | null,
  actorUserId: number | null,
  action: string,
  targetUserId: number | null,
  meta?: Record<string, unknown>
): Promise<void> {
  try {
    await sql`
      INSERT INTO family_audit_logs (group_id, actor_user_id, action, target_user_id, meta)
      VALUES (
        ${groupId},
        ${actorUserId},
        ${action},
        ${targetUserId},
        ${meta ? JSON.stringify(meta) : null}::jsonb
      )
    `;
  } catch {
    /* audit không được làm hỏng nghiệp vụ chính */
  }
}

/** Hết hạn invite/request quá hạn (best-effort). */
export async function expireStaleFamilyRows(): Promise<void> {
  await ensureFamilyTables();
  await sql`
    UPDATE family_memberships
    SET status = 'EXPIRED', responded_at = COALESCE(responded_at, NOW())
    WHERE status IN ('INVITED', 'PENDING_APPROVAL')
      AND expires_at IS NOT NULL
      AND expires_at < NOW()
  `;
}

type PersonalVip = {
  hasPro: boolean;
  isLifetime: boolean;
  expiresAt: string | null;
  username: string;
  locked: boolean;
  /** Giây còn lại của Pro cá nhân (lifetime = rất lớn). */
  remainingSec: number;
  /** Đủ điều kiện tạo/duy trì Gói gia đình: lifetime hoặc còn ≥ 6 tháng. */
  familyEligible: boolean;
};

export async function loadPersonalVip(userId: number): Promise<PersonalVip | null> {
  // Đảm bảo cột đánh dấu hạng key đủ điều kiện Family (idempotent).
  try {
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS family_plan_eligible BOOLEAN DEFAULT FALSE`;
  } catch {
    /* ignore */
  }
  try {
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS vip_tier_code TEXT`;
  } catch {
    /* ignore */
  }

  let rows: SqlRow[] = [];
  try {
    rows = (await sql`
      SELECT
        id,
        username,
        COALESCE(is_lifetime_vip, FALSE) AS is_lifetime_vip,
        vip_expires_at::text AS vip_expires_at,
        COALESCE(family_plan_eligible, FALSE) AS family_plan_eligible,
        vip_tier_code
      FROM users
      WHERE id = ${userId}
      LIMIT 1
    `) as SqlRow[];
  } catch {
    try {
      rows = (await sql`
        SELECT
          id,
          username,
          COALESCE(is_lifetime_vip, FALSE) AS is_lifetime_vip,
          vip_expires_at::text AS vip_expires_at
        FROM users
        WHERE id = ${userId}
        LIMIT 1
      `) as SqlRow[];
    } catch {
      rows = (await sql`
        SELECT id, username
        FROM users
        WHERE id = ${userId}
        LIMIT 1
      `) as SqlRow[];
    }
  }

  const r = rows[0];
  if (!r) return null;

  const isLifetime = Boolean(r.is_lifetime_vip);
  const expiresAt = asStringOrNull(r.vip_expires_at);
  const hasPro = isVipActive({ isLifetime, expiresAtIso: expiresAt });
  const locked = false;
  const tierCode = asStringOrNull(r.vip_tier_code);
  let flagEligible = Boolean(r.family_plan_eligible);

  let remainingSec = 0;
  if (isLifetime) {
    remainingSec = FAMILY_OWNER_MIN_REMAINING_SEC * 100;
  } else if (expiresAt) {
    const ms = new Date(expiresAt).getTime() - Date.now();
    remainingSec = Math.max(0, Math.floor(ms / 1000));
  }

  // Auto-heal: vừa / đang dùng gói dài (còn ≥ ~6 tháng trừ sai số) hoặc tier code 6M+.
  const looksLikeLongPack =
    isLifetime ||
    isFamilyEligibleTierCode(tierCode) ||
    remainingSec >= FAMILY_OWNER_ACTIVATE_DETECT_SEC;

  if (hasPro && looksLikeLongPack && !flagEligible) {
    flagEligible = true;
    try {
      await sql`
        UPDATE users
        SET family_plan_eligible = TRUE
        WHERE id = ${userId}
      `;
    } catch {
      /* ignore */
    }
  }

  // Hết Pro → tắt cờ (lần load sau).
  if (!hasPro && flagEligible) {
    flagEligible = false;
    try {
      await sql`
        UPDATE users
        SET family_plan_eligible = FALSE
        WHERE id = ${userId}
      `;
    } catch {
      /* ignore */
    }
  }

  // Đủ điều kiện Family: còn Pro cá nhân và (lifetime | cờ hạng 6M+ | tier code hợp lệ).
  // Cờ giữ nguyên suốt thời hạn Pro kể cả khi còn < 180 ngày (giữa kỳ key 6 tháng).
  const familyEligible =
    hasPro &&
    !locked &&
    (isLifetime || flagEligible || isFamilyEligibleTierCode(tierCode));

  return {
    hasPro,
    isLifetime,
    expiresAt,
    username: asString(r.username),
    locked,
    remainingSec,
    familyEligible,
  };
}

/** Gọi khi kích hoạt key / gift — đánh dấu user đủ hạng Family nếu tier ≥ 6M. */
export async function markFamilyPlanEligibleFromTier(
  userId: number,
  tierCode: string | null | undefined,
): Promise<void> {
  if (!userId || !isFamilyEligibleTierCode(tierCode)) return;
  try {
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS family_plan_eligible BOOLEAN DEFAULT FALSE`;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS vip_tier_code TEXT`;
  } catch {
    /* ignore */
  }
  try {
    await sql`
      UPDATE users
      SET
        family_plan_eligible = TRUE,
        vip_tier_code = ${String(tierCode).trim().toUpperCase()}
      WHERE id = ${userId}
    `;
  } catch {
    /* ignore */
  }
}

/**
 * Quyền Pro hiệu lực thống nhất:
 * personal OR (ACTIVE member/owner in ACTIVE group AND owner has personal Pro).
 * Owner trong nhóm ACTIVE vẫn lấy Pro từ personal của chính họ (không "kế thừa" chính mình).
 */
export async function hasEffectiveProAccess(userId: number): Promise<EffectiveProAccess> {
  await ensureFamilyTables();
  await expireStaleFamilyRows();

  const empty: EffectiveProAccess = {
    hasPro: false,
    source: "none",
    isLifetime: false,
    personalExpiresAt: null,
    familyGroupId: null,
    familyOwnerUserId: null,
    familyOwnerUsername: null,
    ownerHasPro: false,
  };

  if (!Number.isFinite(userId) || userId <= 0) return empty;

  const personal = await loadPersonalVip(userId);
  if (!personal) return empty;

  if (personal.hasPro && !personal.locked) {
    return {
      hasPro: true,
      source: "personal",
      isLifetime: personal.isLifetime,
      personalExpiresAt: personal.expiresAt,
      familyGroupId: null,
      familyOwnerUserId: null,
      familyOwnerUsername: null,
      ownerHasPro: true,
    };
  }

  const memRows = (await sql`
    SELECT m.id, m.group_id, m.user_id, m.role, m.status, g.owner_user_id, g.status AS group_status
    FROM family_memberships m
    INNER JOIN family_groups g ON g.id = m.group_id
    WHERE m.user_id = ${userId}
      AND m.status = 'ACTIVE'
      AND g.status = 'ACTIVE'
    LIMIT 1
  `) as SqlRow[];

  const mem = memRows[0];
  if (!mem) {
    return {
      ...empty,
      personalExpiresAt: personal.expiresAt,
      isLifetime: personal.isLifetime,
    };
  }

  const ownerId = asInt(mem.owner_user_id);
  if (ownerId === userId) {
    return {
      ...empty,
      personalExpiresAt: personal.expiresAt,
      isLifetime: personal.isLifetime,
      familyGroupId: asString(mem.group_id),
      familyOwnerUserId: ownerId,
      familyOwnerUsername: personal.username,
      ownerHasPro: false,
    };
  }

  const ownerVip = await loadPersonalVip(ownerId);
  if (!ownerVip || ownerVip.locked || !ownerVip.familyEligible) {
    return {
      ...empty,
      personalExpiresAt: personal.expiresAt,
      isLifetime: personal.isLifetime,
      familyGroupId: asString(mem.group_id),
      familyOwnerUserId: ownerId,
      familyOwnerUsername: ownerVip?.username ?? null,
      ownerHasPro: false,
    };
  }

  return {
    hasPro: true,
    source: "family",
    isLifetime: false,
    personalExpiresAt: personal.expiresAt,
    familyGroupId: asString(mem.group_id),
    familyOwnerUserId: ownerId,
    familyOwnerUsername: ownerVip.username,
    ownerHasPro: true,
  };
}

export async function countActiveMembers(groupId: string): Promise<number> {
  const rows = (await sql`
    SELECT COUNT(*)::int AS c
    FROM family_memberships
    WHERE group_id = ${groupId}
      AND status = 'ACTIVE'
      AND role = 'MEMBER'
  `) as SqlRow[];
  return asInt(rows[0]?.c, 0);
}

export async function getGroupById(groupId: string): Promise<FamilyGroupRow | null> {
  const rows = (await sql`
    SELECT * FROM family_groups WHERE id = ${groupId} LIMIT 1
  `) as SqlRow[];
  return rows[0] ? mapGroup(rows[0]) : null;
}

export async function getActiveGroupForOwner(ownerUserId: number): Promise<FamilyGroupRow | null> {
  const rows = (await sql`
    SELECT * FROM family_groups
    WHERE owner_user_id = ${ownerUserId}
      AND status = 'ACTIVE'
    LIMIT 1
  `) as SqlRow[];
  return rows[0] ? mapGroup(rows[0]) : null;
}

export async function getActiveMembershipForUser(
  userId: number
): Promise<(FamilyMembershipRow & { groupStatus: FamilyGroupStatus; ownerUserId: number }) | null> {
  const rows = (await sql`
    SELECT m.*, g.status AS group_status, g.owner_user_id
    FROM family_memberships m
    INNER JOIN family_groups g ON g.id = m.group_id
    WHERE m.user_id = ${userId} AND m.status = 'ACTIVE'
    LIMIT 1
  `) as SqlRow[];
  if (!rows[0]) return null;
  const m = mapMembership(rows[0]);
  return {
    ...m,
    groupStatus: asString(rows[0].group_status) as FamilyGroupStatus,
    ownerUserId: asInt(rows[0].owner_user_id),
  };
}

async function findUserIdByUsernameOrUid(
  query: string
): Promise<{ id: number; username: string; uid: string | null } | null> {
  const q = query.trim();
  if (!q) return null;
  const rows = (await sql`
    SELECT id, username, uid
    FROM users
    WHERE lower(username) = lower(${q})
       OR (uid IS NOT NULL AND uid = ${q})
    LIMIT 1
  `) as SqlRow[];
  if (!rows[0]) return null;
  return {
    id: asInt(rows[0].id),
    username: asString(rows[0].username),
    uid: asStringOrNull(rows[0].uid),
  };
}

async function assertNoOpenInviteCooldown(
  groupId: string,
  targetUserId: number
): Promise<ServiceResult<true>> {
  const rows = (await sql`
    SELECT id, status, responded_at, created_at
    FROM family_memberships
    WHERE group_id = ${groupId}
      AND user_id = ${targetUserId}
      AND status = 'REJECTED'
      AND responded_at IS NOT NULL
      AND responded_at > NOW() - (${FAMILY_REINVITE_COOLDOWN_MS}::bigint * INTERVAL '1 millisecond')
    ORDER BY responded_at DESC
    LIMIT 1
  `) as SqlRow[];

  if (rows[0]) {
    return {
      ok: false,
      code: "COOLDOWN",
      error: "Chưa hết thời gian chờ 24 giờ sau lần từ chối trước. Thử lại sau.",
    };
  }
  return { ok: true, data: true };
}

/** Tạo nhóm — chỉ user đang có Pro cá nhân, chưa ACTIVE ở nhóm khác, chưa làm owner ACTIVE. */

/** Public: user đủ điều kiện làm chủ / duy trì chia sẻ Gói gia đình (key ≥ 6 tháng hoặc lifetime). */
export async function isFamilyOwnerEligible(userId: number): Promise<boolean> {
  const p = await loadPersonalVip(userId);
  return Boolean(p && p.familyEligible);
}

export async function createFamilyGroup(
  actorUserId: number,
  nameRaw: string,
  maxMembersRaw?: number
): Promise<ServiceResult<{ group: FamilyGroupRow }>> {
  await ensureFamilyTables();
  await expireStaleFamilyRows();

  const name = String(nameRaw || "").trim().slice(0, 80);
  if (!name) {
    return { ok: false, code: "VALIDATION", error: "Tên nhóm không được để trống." };
  }

  let maxMembers = FAMILY_DEFAULT_MAX_MEMBERS;
  if (maxMembersRaw != null) {
    maxMembers = Math.trunc(Number(maxMembersRaw));
    if (!Number.isFinite(maxMembers) || maxMembers < 1 || maxMembers > 20) {
      return { ok: false, code: "VALIDATION", error: "Số thành viên tối đa phải từ 1 đến 20." };
    }
  }

  const personal = await loadPersonalVip(actorUserId);
  if (!personal) {
    return { ok: false, code: "NOT_FOUND", error: "Không tìm thấy tài khoản." };
  }
  if (personal.locked) {
    return { ok: false, code: "FORBIDDEN", error: "Tài khoản đang bị khóa." };
  }
  if (!personal.hasPro) {
    return {
      ok: false,
      code: "NO_PRO",
      error: "Chỉ tài khoản đang có Pro cá nhân mới tạo được nhóm gia đình.",
    };
  }
  if (!personal.familyEligible) {
    return {
      ok: false,
      code: "TIER_TOO_LOW",
      error:
        "Cần key từ 6 tháng trở lên. Mua tại /mua-key.",
    };
  }

  const existingActive = await getActiveMembershipForUser(actorUserId);
  if (existingActive) {
    return {
      ok: false,
      code: "ALREADY_IN_GROUP",
      error: "Bạn đang ở trong một nhóm gia đình. Hãy rời hoặc giải tán nhóm hiện tại trước.",
    };
  }

  // Nhóm ACTIVE sẵn → trả về nhóm (UI refresh), không báo lỗi mơ hồ.
  const owned = await getActiveGroupForOwner(actorUserId);
  if (owned) {
    await ensureOwnerMembership(owned.id, actorUserId);
    if (owned.maxMembers !== maxMembers || owned.name !== name) {
      await sql`
        UPDATE family_groups
        SET name = ${name}, max_members = ${maxMembers}, updated_at = NOW()
        WHERE id = ${owned.id}::uuid
      `;
    }
    const refreshed = (await getActiveGroupForOwner(actorUserId)) || owned;
    return { ok: true, data: { group: refreshed } };
  }

  // Đã từng có nhóm (DISBANDED / SUSPENDED) — unique owner_user_id: kích hoạt lại.
  const anyRows = (await sql`
    SELECT * FROM family_groups
    WHERE owner_user_id = ${actorUserId}
    ORDER BY created_at DESC
    LIMIT 1
  `) as SqlRow[];

  if (anyRows[0]) {
    const prev = mapGroup(anyRows[0]);
    await sql`
      UPDATE family_groups
      SET
        name = ${name},
        max_members = ${maxMembers},
        status = 'ACTIVE',
        disbanded_at = NULL,
        updated_at = NOW()
      WHERE id = ${prev.id}::uuid
    `;
    await ensureOwnerMembership(prev.id, actorUserId);
    await writeAudit(prev.id, actorUserId, "REACTIVATE_GROUP", actorUserId, {
      name,
      maxMembers,
    });
    const group = (await getGroupById(prev.id)) || {
      ...prev,
      name,
      maxMembers,
      status: "ACTIVE" as FamilyGroupStatus,
      disbandedAt: null,
    };
    return { ok: true, data: { group } };
  }

  try {
    const inserted = (await sql`
      INSERT INTO family_groups (owner_user_id, name, max_members, status)
      VALUES (${actorUserId}, ${name}, ${maxMembers}, 'ACTIVE')
      RETURNING *
    `) as SqlRow[];

    const group = mapGroup(inserted[0]);
    await ensureOwnerMembership(group.id, actorUserId);
    await writeAudit(group.id, actorUserId, "CREATE_GROUP", actorUserId, {
      name,
      maxMembers,
    });
    return { ok: true, data: { group } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/unique|duplicate/i.test(msg)) {
      const again = await getActiveGroupForOwner(actorUserId);
      if (again) {
        await ensureOwnerMembership(again.id, actorUserId);
        return { ok: true, data: { group: again } };
      }
      return {
        ok: false,
        code: "ALREADY_OWNER",
        error: "Không tạo được nhóm. Thử tải lại trang.",
      };
    }
    return { ok: false, code: "DB", error: msg };
  }
}

/** Đảm bảo có membership OWNER ACTIVE cho chủ nhóm. */
async function ensureOwnerMembership(groupId: string, ownerUserId: number): Promise<void> {
  const existing = (await sql`
    SELECT id, status FROM family_memberships
    WHERE group_id = ${groupId}::uuid
      AND user_id = ${ownerUserId}
      AND role = 'OWNER'
    LIMIT 1
  `) as SqlRow[];
  if (existing[0]) {
    if (asString(existing[0].status) !== "ACTIVE") {
      await sql`
        UPDATE family_memberships
        SET status = 'ACTIVE', responded_at = NOW()
        WHERE id = ${asString(existing[0].id)}::uuid
      `;
    }
    return;
  }
  await sql`
    INSERT INTO family_memberships (
      group_id, user_id, role, status, invited_by_user_id, direction, responded_at
    )
    VALUES (
      ${groupId}::uuid,
      ${ownerUserId},
      'OWNER',
      'ACTIVE',
      ${ownerUserId},
      'OWNER_INVITE',
      NOW()
    )
  `;
}

/** Owner gửi lời mời tới username hoặc UID. */
export async function inviteMember(
  actorUserId: number,
  targetQuery: string
): Promise<ServiceResult<{ membership: FamilyMembershipRow }>> {
  await ensureFamilyTables();
  await expireStaleFamilyRows();

  const group = await getActiveGroupForOwner(actorUserId);
  if (!group) {
    return { ok: false, code: "NO_GROUP", error: "Bạn chưa có nhóm gia đình đang hoạt động." };
  }

  const personal = await loadPersonalVip(actorUserId);
  if (!personal?.hasPro || personal.locked) {
    return {
      ok: false,
      code: "NO_PRO",
      error: "Chủ nhóm cần đang có Pro cá nhân để gửi lời mời.",
    };
  }

  const target = await findUserIdByUsernameOrUid(targetQuery);
  if (!target) {
    return { ok: false, code: "USER_NOT_FOUND", error: "Không tìm thấy người dùng." };
  }
  if (target.id === actorUserId) {
    return { ok: false, code: "VALIDATION", error: "Không thể mời chính mình." };
  }

  const targetActive = await getActiveMembershipForUser(target.id);
  if (targetActive) {
    return {
      ok: false,
      code: "TARGET_IN_GROUP",
      error: "Người này đang ở trong một nhóm gia đình khác.",
    };
  }

  const openRows = (await sql`
    SELECT id, status FROM family_memberships
    WHERE group_id = ${group.id}::uuid
      AND user_id = ${target.id}
      AND status IN ('INVITED', 'PENDING_APPROVAL')
    LIMIT 1
  `) as SqlRow[];
  if (openRows[0]) {
    return {
      ok: false,
      code: "DUPLICATE_OPEN",
      error: "Đã có lời mời hoặc yêu cầu đang chờ với người này.",
    };
  }

  const cooldown = await assertNoOpenInviteCooldown(group.id, target.id);
  if (!cooldown.ok) return cooldown;

  const used = await countActiveMembers(group.id);
  if (used >= group.maxMembers) {
    return {
      ok: false,
      code: "FULL",
      error: "Nhóm đã đủ số thành viên tối đa.",
    };
  }

  const expiresAt = new Date(Date.now() + FAMILY_INVITE_TTL_MS).toISOString();

  try {
    const inserted = (await sql`
      INSERT INTO family_memberships (
        group_id, user_id, role, status, invited_by_user_id, direction, expires_at
      )
      VALUES (
        ${group.id}::uuid,
        ${target.id},
        'MEMBER',
        'INVITED',
        ${actorUserId},
        'OWNER_INVITE',
        ${expiresAt}::timestamptz
      )
      RETURNING *
    `) as SqlRow[];

    await writeAudit(group.id, actorUserId, "INVITE", target.id, {
      targetUsername: target.username,
    });

    const membership = mapMembership({
      ...inserted[0],
      username: target.username,
      uid: target.uid,
    });
    return { ok: true, data: { membership } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/unique|duplicate/i.test(msg)) {
      return {
        ok: false,
        code: "DUPLICATE_OPEN",
        error: "Đã có lời mời hoặc yêu cầu đang chờ với người này.",
      };
    }
    return { ok: false, code: "DB", error: msg };
  }
}

/** Người được mời chấp nhận hoặc từ chối. */
export async function respondToInvite(
  actorUserId: number,
  membershipId: string,
  decision: "accept" | "reject"
): Promise<ServiceResult<{ membership: FamilyMembershipRow }>> {
  await ensureFamilyTables();
  await expireStaleFamilyRows();

  const rows = (await sql`
    SELECT m.*, g.status AS group_status, g.max_members, g.owner_user_id
    FROM family_memberships m
    INNER JOIN family_groups g ON g.id = m.group_id
    WHERE m.id = ${membershipId}::uuid
    LIMIT 1
  `) as SqlRow[];

  const row = rows[0];
  if (!row) {
    return { ok: false, code: "NOT_FOUND", error: "Không tìm thấy lời mời." };
  }
  if (asInt(row.user_id) !== actorUserId) {
    return { ok: false, code: "FORBIDDEN", error: "Bạn không phải người được mời." };
  }
  if (asString(row.status) !== "INVITED") {
    return { ok: false, code: "INVALID_STATE", error: "Lời mời không còn hiệu lực." };
  }
  if (asString(row.group_status) !== "ACTIVE") {
    return { ok: false, code: "GROUP_INACTIVE", error: "Nhóm không còn hoạt động." };
  }

  if (decision === "reject") {
    const updated = (await sql`
      UPDATE family_memberships
      SET status = 'REJECTED', responded_at = NOW()
      WHERE id = ${membershipId}::uuid AND status = 'INVITED'
      RETURNING *
    `) as SqlRow[];
    await writeAudit(asString(row.group_id), actorUserId, "REJECT_INVITE", actorUserId, {});
    return { ok: true, data: { membership: mapMembership(updated[0] || row) } };
  }

  const already = await getActiveMembershipForUser(actorUserId);
  if (already) {
    return {
      ok: false,
      code: "ALREADY_IN_GROUP",
      error: "Bạn đang ở trong một nhóm khác. Hãy rời nhóm đó trước.",
    };
  }

  const used = await countActiveMembers(asString(row.group_id));
  const maxMembers = asInt(row.max_members, FAMILY_DEFAULT_MAX_MEMBERS);
  if (used >= maxMembers) {
    return { ok: false, code: "FULL", error: "Nhóm đã đủ chỗ." };
  }

  const ownerVip = await loadPersonalVip(asInt(row.owner_user_id));
  if (!ownerVip?.familyEligible || ownerVip.locked) {
    return {
      ok: false,
      code: "OWNER_NO_PRO",
      error: "Chủ nhóm hiện không còn Pro. Không thể tham gia lúc này.",
    };
  }

  try {
    const updated = (await sql`
      UPDATE family_memberships
      SET status = 'ACTIVE', responded_at = NOW(), expires_at = NULL
      WHERE id = ${membershipId}::uuid AND status = 'INVITED'
      RETURNING *
    `) as SqlRow[];

    if (!updated[0]) {
      return { ok: false, code: "INVALID_STATE", error: "Lời mời không còn hiệu lực." };
    }

    await sql`
      UPDATE family_memberships
      SET status = 'CANCELLED', responded_at = COALESCE(responded_at, NOW())
      WHERE user_id = ${actorUserId}
        AND status IN ('INVITED', 'PENDING_APPROVAL')
        AND id <> ${membershipId}::uuid
    `;

    await writeAudit(asString(row.group_id), actorUserId, "ACCEPT_INVITE", actorUserId, {});
    return { ok: true, data: { membership: mapMembership(updated[0]) } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/unique|duplicate/i.test(msg)) {
      return {
        ok: false,
        code: "ALREADY_IN_GROUP",
        error: "Bạn đã ở trong một nhóm gia đình.",
      };
    }
    return { ok: false, code: "DB", error: msg };
  }
}

/** User B gửi yêu cầu tham gia nhóm của owner (username/uid owner hoặc groupId). */
export async function requestJoin(
  actorUserId: number,
  ownerQuery: string
): Promise<ServiceResult<{ membership: FamilyMembershipRow }>> {
  await ensureFamilyTables();
  await expireStaleFamilyRows();

  const already = await getActiveMembershipForUser(actorUserId);
  if (already) {
    return {
      ok: false,
      code: "ALREADY_IN_GROUP",
      error: "Bạn đang ở trong một nhóm gia đình.",
    };
  }

  let group: FamilyGroupRow | null = null;
  const q = ownerQuery.trim();
  if (/^[0-9a-f-]{36}$/i.test(q)) {
    group = await getGroupById(q);
    if (group && group.status !== "ACTIVE") group = null;
  }
  if (!group) {
    const owner = await findUserIdByUsernameOrUid(q);
    if (!owner) {
      return { ok: false, code: "USER_NOT_FOUND", error: "Không tìm thấy chủ nhóm." };
    }
    group = await getActiveGroupForOwner(owner.id);
  }
  if (!group) {
    return { ok: false, code: "NO_GROUP", error: "Chủ nhóm chưa có nhóm gia đình đang mở." };
  }
  if (group.ownerUserId === actorUserId) {
    return { ok: false, code: "VALIDATION", error: "Bạn đã là chủ nhóm này." };
  }

  const openRows = (await sql`
    SELECT id FROM family_memberships
    WHERE group_id = ${group.id}::uuid
      AND user_id = ${actorUserId}
      AND status IN ('INVITED', 'PENDING_APPROVAL')
    LIMIT 1
  `) as SqlRow[];
  if (openRows[0]) {
    return {
      ok: false,
      code: "DUPLICATE_OPEN",
      error: "Đã có lời mời hoặc yêu cầu đang chờ.",
    };
  }

  const cooldown = await assertNoOpenInviteCooldown(group.id, actorUserId);
  if (!cooldown.ok) return cooldown;

  const used = await countActiveMembers(group.id);
  if (used >= group.maxMembers) {
    return { ok: false, code: "FULL", error: "Nhóm đã đủ thành viên." };
  }

  const expiresAt = new Date(Date.now() + FAMILY_INVITE_TTL_MS).toISOString();

  try {
    const inserted = (await sql`
      INSERT INTO family_memberships (
        group_id, user_id, role, status, invited_by_user_id, direction, expires_at
      )
      VALUES (
        ${group.id}::uuid,
        ${actorUserId},
        'MEMBER',
        'PENDING_APPROVAL',
        ${actorUserId},
        'MEMBER_REQUEST',
        ${expiresAt}::timestamptz
      )
      RETURNING *
    `) as SqlRow[];

    await writeAudit(group.id, actorUserId, "REQUEST_JOIN", group.ownerUserId, {});
    return { ok: true, data: { membership: mapMembership(inserted[0]) } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/unique|duplicate/i.test(msg)) {
      return {
        ok: false,
        code: "DUPLICATE_OPEN",
        error: "Đã có lời mời hoặc yêu cầu đang chờ.",
      };
    }
    return { ok: false, code: "DB", error: msg };
  }
}

/** Owner duyệt hoặc từ chối yêu cầu tham gia. */
export async function respondToJoinRequest(
  actorUserId: number,
  membershipId: string,
  decision: "approve" | "reject"
): Promise<ServiceResult<{ membership: FamilyMembershipRow }>> {
  await ensureFamilyTables();
  await expireStaleFamilyRows();

  const rows = (await sql`
    SELECT m.*, g.status AS group_status, g.max_members, g.owner_user_id
    FROM family_memberships m
    INNER JOIN family_groups g ON g.id = m.group_id
    WHERE m.id = ${membershipId}::uuid
    LIMIT 1
  `) as SqlRow[];

  const row = rows[0];
  if (!row) {
    return { ok: false, code: "NOT_FOUND", error: "Không tìm thấy yêu cầu." };
  }
  if (asInt(row.owner_user_id) !== actorUserId) {
    return { ok: false, code: "FORBIDDEN", error: "Chỉ chủ nhóm mới duyệt yêu cầu." };
  }
  if (asString(row.status) !== "PENDING_APPROVAL") {
    return { ok: false, code: "INVALID_STATE", error: "Yêu cầu không còn hiệu lực." };
  }
  if (asString(row.group_status) !== "ACTIVE") {
    return { ok: false, code: "GROUP_INACTIVE", error: "Nhóm không còn hoạt động." };
  }

  const targetUserId = asInt(row.user_id);

  if (decision === "reject") {
    const updated = (await sql`
      UPDATE family_memberships
      SET status = 'REJECTED', responded_at = NOW()
      WHERE id = ${membershipId}::uuid AND status = 'PENDING_APPROVAL'
      RETURNING *
    `) as SqlRow[];
    await writeAudit(asString(row.group_id), actorUserId, "REJECT_REQUEST", targetUserId, {});
    return { ok: true, data: { membership: mapMembership(updated[0] || row) } };
  }

  const personal = await loadPersonalVip(actorUserId);
  if (!personal?.hasPro || personal.locked) {
    return {
      ok: false,
      code: "NO_PRO",
      error: "Chủ nhóm cần đang có Pro để duyệt thành viên.",
    };
  }

  const targetActive = await getActiveMembershipForUser(targetUserId);
  if (targetActive) {
    await sql`
      UPDATE family_memberships
      SET status = 'CANCELLED', responded_at = NOW()
      WHERE id = ${membershipId}::uuid
    `;
    return {
      ok: false,
      code: "TARGET_IN_GROUP",
      error: "Người dùng đã ở trong nhóm khác.",
    };
  }

  const used = await countActiveMembers(asString(row.group_id));
  const maxMembers = asInt(row.max_members, FAMILY_DEFAULT_MAX_MEMBERS);
  if (used >= maxMembers) {
    return { ok: false, code: "FULL", error: "Nhóm đã đủ chỗ." };
  }

  try {
    const updated = (await sql`
      UPDATE family_memberships
      SET status = 'ACTIVE', responded_at = NOW(), expires_at = NULL
      WHERE id = ${membershipId}::uuid AND status = 'PENDING_APPROVAL'
      RETURNING *
    `) as SqlRow[];

    if (!updated[0]) {
      return { ok: false, code: "INVALID_STATE", error: "Yêu cầu không còn hiệu lực." };
    }

    await sql`
      UPDATE family_memberships
      SET status = 'CANCELLED', responded_at = COALESCE(responded_at, NOW())
      WHERE user_id = ${targetUserId}
        AND status IN ('INVITED', 'PENDING_APPROVAL')
        AND id <> ${membershipId}::uuid
    `;

    await writeAudit(asString(row.group_id), actorUserId, "APPROVE_REQUEST", targetUserId, {});
    return { ok: true, data: { membership: mapMembership(updated[0]) } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/unique|duplicate/i.test(msg)) {
      return {
        ok: false,
        code: "TARGET_IN_GROUP",
        error: "Người dùng đã ở trong nhóm khác.",
      };
    }
    return { ok: false, code: "DB", error: msg };
  }
}

/** Member tự rời nhóm (không dùng cho owner). */
export async function leaveFamilyGroup(
  actorUserId: number
): Promise<ServiceResult<{ left: true }>> {
  await ensureFamilyTables();

  const mem = await getActiveMembershipForUser(actorUserId);
  if (!mem) {
    return { ok: false, code: "NOT_IN_GROUP", error: "Bạn không ở trong nhóm nào." };
  }
  if (mem.role === "OWNER") {
    return {
      ok: false,
      code: "OWNER_CANNOT_LEAVE",
      error: "Chủ nhóm không thể rời theo cách này. Hãy giải tán nhóm.",
    };
  }

  await sql`
    UPDATE family_memberships
    SET status = 'LEFT', responded_at = NOW()
    WHERE id = ${mem.id}::uuid AND status = 'ACTIVE'
  `;
  await writeAudit(mem.groupId, actorUserId, "LEAVE", actorUserId, {});
  return { ok: true, data: { left: true } };
}

/** Owner kick member. */
export async function removeMember(
  actorUserId: number,
  targetUserId: number
): Promise<ServiceResult<{ removed: true }>> {
  await ensureFamilyTables();

  const group = await getActiveGroupForOwner(actorUserId);
  if (!group) {
    return { ok: false, code: "NO_GROUP", error: "Bạn không phải chủ nhóm đang hoạt động." };
  }
  if (targetUserId === actorUserId) {
    return { ok: false, code: "VALIDATION", error: "Không thể xóa chính chủ nhóm." };
  }

  const rows = (await sql`
    SELECT id, role, status FROM family_memberships
    WHERE group_id = ${group.id}::uuid
      AND user_id = ${targetUserId}
      AND status = 'ACTIVE'
    LIMIT 1
  `) as SqlRow[];

  if (!rows[0] || asString(rows[0].role) === "OWNER") {
    return { ok: false, code: "NOT_FOUND", error: "Không tìm thấy thành viên trong nhóm." };
  }

  await sql`
    UPDATE family_memberships
    SET status = 'REMOVED', responded_at = NOW()
    WHERE id = ${asString(rows[0].id)}::uuid
  `;
  await writeAudit(group.id, actorUserId, "REMOVE", targetUserId, {});
  return { ok: true, data: { removed: true } };
}

/** Owner giải tán nhóm. */
export async function disbandFamilyGroup(
  actorUserId: number
): Promise<ServiceResult<{ disbanded: true }>> {
  await ensureFamilyTables();

  const group = await getActiveGroupForOwner(actorUserId);
  if (!group) {
    return { ok: false, code: "NO_GROUP", error: "Không có nhóm để giải tán." };
  }

  await sql`
    UPDATE family_groups
    SET status = 'DISBANDED', disbanded_at = NOW(), updated_at = NOW()
    WHERE id = ${group.id}::uuid AND status = 'ACTIVE'
  `;

  await sql`
    UPDATE family_memberships
    SET status = CASE
      WHEN status IN ('INVITED', 'PENDING_APPROVAL') THEN 'CANCELLED'
      WHEN status = 'ACTIVE' THEN 'EXPIRED'
      ELSE status
    END,
    responded_at = COALESCE(responded_at, NOW())
    WHERE group_id = ${group.id}::uuid
      AND status IN ('INVITED', 'PENDING_APPROVAL', 'ACTIVE')
  `;

  await writeAudit(group.id, actorUserId, "DISBAND", actorUserId, {});
  return { ok: true, data: { disbanded: true } };
}

/** Hủy lời mời / yêu cầu đang mở (người gửi hoặc owner). */
export async function cancelOpenMembership(
  actorUserId: number,
  membershipId: string
): Promise<ServiceResult<{ cancelled: true }>> {
  await ensureFamilyTables();

  const rows = (await sql`
    SELECT m.*, g.owner_user_id
    FROM family_memberships m
    INNER JOIN family_groups g ON g.id = m.group_id
    WHERE m.id = ${membershipId}::uuid
    LIMIT 1
  `) as SqlRow[];

  const row = rows[0];
  if (!row) {
    return { ok: false, code: "NOT_FOUND", error: "Không tìm thấy bản ghi." };
  }

  const status = asString(row.status);
  if (status !== "INVITED" && status !== "PENDING_APPROVAL") {
    return { ok: false, code: "INVALID_STATE", error: "Chỉ hủy được lời mời/yêu cầu đang chờ." };
  }

  const ownerId = asInt(row.owner_user_id);
  const userId = asInt(row.user_id);
  const invitedBy = row.invited_by_user_id == null ? null : asInt(row.invited_by_user_id);
  const allowed =
    actorUserId === ownerId ||
    actorUserId === userId ||
    (invitedBy != null && actorUserId === invitedBy);

  if (!allowed) {
    return { ok: false, code: "FORBIDDEN", error: "Không có quyền hủy." };
  }

  await sql`
    UPDATE family_memberships
    SET status = 'CANCELLED', responded_at = NOW()
    WHERE id = ${membershipId}::uuid
      AND status IN ('INVITED', 'PENDING_APPROVAL')
  `;
  await writeAudit(asString(row.group_id), actorUserId, "CANCEL", userId, { status });
  return { ok: true, data: { cancelled: true } };
}

export type FamilyOverview = {
  access: EffectiveProAccess;
  group: FamilyGroupRow | null;
  members: FamilyMembershipRow[];
  pendingInvitesForMe: FamilyMembershipRow[];
  pendingRequestsForOwner: FamilyMembershipRow[];
  myOpenOutgoing: FamilyMembershipRow[];
  activeMemberCount: number;
  slotsRemaining: number;
};

/** Tổng quan nhóm + quyền Pro cho user hiện tại. */
export async function getFamilyOverview(userId: number): Promise<FamilyOverview> {
  await ensureFamilyTables();
  await expireStaleFamilyRows();

  const access = await hasEffectiveProAccess(userId);
  const activeMem = await getActiveMembershipForUser(userId);

  let group: FamilyGroupRow | null = null;
  let members: FamilyMembershipRow[] = [];
  let activeMemberCount = 0;
  let slotsRemaining = 0;
  let pendingRequestsForOwner: FamilyMembershipRow[] = [];

  if (activeMem) {
    group = await getGroupById(activeMem.groupId);
    if (group) {
      const memberRows = (await sql`
        SELECT m.*, u.username, u.uid
        FROM family_memberships m
        LEFT JOIN users u ON u.id = m.user_id
        WHERE m.group_id = ${group.id}::uuid
          AND m.status = 'ACTIVE'
        ORDER BY CASE WHEN m.role = 'OWNER' THEN 0 ELSE 1 END, m.created_at ASC
      `) as SqlRow[];
      members = memberRows.map(mapMembership);
      activeMemberCount = await countActiveMembers(group.id);
      slotsRemaining = Math.max(0, group.maxMembers - activeMemberCount);

      if (group.ownerUserId === userId) {
        const reqRows = (await sql`
          SELECT m.*, u.username, u.uid
          FROM family_memberships m
          LEFT JOIN users u ON u.id = m.user_id
          WHERE m.group_id = ${group.id}::uuid
            AND m.status = 'PENDING_APPROVAL'
          ORDER BY m.created_at ASC
        `) as SqlRow[];
        pendingRequestsForOwner = reqRows.map(mapMembership);
      }
    }
  } else {
    const owned = await getActiveGroupForOwner(userId);
    if (owned) {
      group = owned;
    }
  }

  const inviteRows = (await sql`
    SELECT m.*, u.username, u.uid, g.name AS group_name
    FROM family_memberships m
    INNER JOIN family_groups g ON g.id = m.group_id
    LEFT JOIN users u ON u.id = g.owner_user_id
    WHERE m.user_id = ${userId}
      AND m.status = 'INVITED'
      AND g.status = 'ACTIVE'
    ORDER BY m.created_at DESC
  `) as SqlRow[];
  const pendingInvitesForMe = inviteRows.map(mapMembership);

  const outRows = (await sql`
    SELECT m.*, u.username, u.uid
    FROM family_memberships m
    LEFT JOIN users u ON u.id = m.user_id
    WHERE (
      (m.invited_by_user_id = ${userId} AND m.status = 'INVITED')
      OR (m.user_id = ${userId} AND m.status = 'PENDING_APPROVAL')
    )
    ORDER BY m.created_at DESC
  `) as SqlRow[];
  const myOpenOutgoing = outRows.map(mapMembership);

  return {
    access,
    group,
    members,
    pendingInvitesForMe,
    pendingRequestsForOwner,
    myOpenOutgoing,
    activeMemberCount,
    slotsRemaining,
  };
}
