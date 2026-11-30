"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Users,
  UserPlus,
  Crown,
  Loader2,
  RefreshCw,
  LogIn,
  Check,
  X,
  LogOut,
  Trash2,
  Send,
  Shield,
  AlertCircle,
  Inbox,
  ArrowLeft,
} from "lucide-react";

type ProAccessSource = "none" | "personal" | "family";

type EffectiveProAccess = {
  hasPro: boolean;
  source: ProAccessSource;
  isLifetime: boolean;
  personalExpiresAt: string | null;
  familyGroupId: string | null;
  familyOwnerUserId: number | null;
  familyOwnerUsername: string | null;
  ownerHasPro: boolean;
};

type FamilyGroup = {
  id: string;
  ownerUserId: number;
  name: string;
  maxMembers: number;
  status: string;
  createdAt: string;
  updatedAt: string;
  disbandedAt: string | null;
};

type FamilyMembership = {
  id: string;
  groupId: string;
  userId: number;
  role: "OWNER" | "MEMBER";
  status: string;
  invitedByUserId: number | null;
  direction: string;
  createdAt: string;
  respondedAt: string | null;
  expiresAt: string | null;
  note: string | null;
  username?: string | null;
  uid?: string | null;
};

type OverviewResponse = {
  ok: boolean;
  error?: string;
  code?: string;
  access?: EffectiveProAccess;
  group?: FamilyGroup | null;
  members?: FamilyMembership[];
  pendingInvitesForMe?: FamilyMembership[];
  pendingRequestsForOwner?: FamilyMembership[];
  myOpenOutgoing?: FamilyMembership[];
  activeMemberCount?: number;
  slotsRemaining?: number;
};

type ToastKind = "ok" | "err" | "info";

function accessLabel(access: EffectiveProAccess | null | undefined): string {
  if (!access) return "Chưa xác định";
  if (!access.hasPro) return "Không có Pro";
  if (access.source === "personal") {
    return access.isLifetime ? "Pro cá nhân · Vĩnh viễn" : "Pro cá nhân";
  }
  if (access.source === "family") {
    const owner = access.familyOwnerUsername ? `@${access.familyOwnerUsername}` : "chủ nhóm";
    return `Pro gia đình (từ ${owner})`;
  }
  return "Không có Pro";
}

function roleLabel(role: string): string {
  if (role === "OWNER") return "Chủ nhóm";
  return "Thành viên";
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  try {
    return new Date(t).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

export default function FamilyPlanPanel() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [toast, setToast] = useState<{ kind: ToastKind; text: string } | null>(null);

  const [access, setAccess] = useState<EffectiveProAccess | null>(null);
  const [group, setGroup] = useState<FamilyGroup | null>(null);
  const [members, setMembers] = useState<FamilyMembership[]>([]);
  const [pendingInvitesForMe, setPendingInvitesForMe] = useState<FamilyMembership[]>([]);
  const [pendingRequestsForOwner, setPendingRequestsForOwner] = useState<FamilyMembership[]>([]);
  const [myOpenOutgoing, setMyOpenOutgoing] = useState<FamilyMembership[]>([]);
  const [activeMemberCount, setActiveMemberCount] = useState(0);
  const [slotsRemaining, setSlotsRemaining] = useState(0);

  const [groupName, setGroupName] = useState("");
  const [inviteTarget, setInviteTarget] = useState("");
  const [joinOwner, setJoinOwner] = useState("");
  const [disbandConfirm, setDisbandConfirm] = useState(false);
  const [removeTargetId, setRemoveTargetId] = useState<number | null>(null);

  const showToast = useCallback((kind: ToastKind, text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 4200);
  }, []);

  const applyOverview = useCallback((data: OverviewResponse) => {
    setAccess(data.access ?? null);
    setGroup(data.group ?? null);
    setMembers(Array.isArray(data.members) ? data.members : []);
    setPendingInvitesForMe(Array.isArray(data.pendingInvitesForMe) ? data.pendingInvitesForMe : []);
    setPendingRequestsForOwner(
      Array.isArray(data.pendingRequestsForOwner) ? data.pendingRequestsForOwner : []
    );
    setMyOpenOutgoing(Array.isArray(data.myOpenOutgoing) ? data.myOpenOutgoing : []);
    setActiveMemberCount(Number(data.activeMemberCount || 0));
    setSlotsRemaining(Number(data.slotsRemaining || 0));
  }, []);

  const load = useCallback(
    async (opts?: { soft?: boolean }) => {
      const soft = !!opts?.soft;
      if (soft) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setUnauthorized(false);
      try {
        const res = await fetch("/api/family", {
          method: "GET",
          credentials: "include",
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as OverviewResponse;
        if (res.status === 401 || data.code === "UNAUTHORIZED") {
          setUnauthorized(true);
          setAccess(null);
          setGroup(null);
          setMembers([]);
          setPendingInvitesForMe([]);
          setPendingRequestsForOwner([]);
          setMyOpenOutgoing([]);
          return;
        }
        if (!res.ok || !data.ok) {
          setError(data.error || "Không tải được thông tin nhóm gia đình.");
          return;
        }
        applyOverview(data);
      } catch {
        setError("Lỗi mạng. Kiểm tra kết nối rồi thử lại.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [applyOverview]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const postAction = useCallback(
    async (action: string, body: Record<string, unknown> = {}) => {
      setActing(action);
      setError(null);
      try {
        const res = await fetch("/api/family", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...body }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          code?: string;
        };
        if (res.status === 401 || data.code === "UNAUTHORIZED") {
          setUnauthorized(true);
          showToast("err", "Phiên đăng nhập đã hết. Hãy đăng nhập lại.");
          return false;
        }
        if (!res.ok || !data.ok) {
          showToast("err", data.error || "Thao tác thất bại.");
          return false;
        }
        showToast("ok", "Đã cập nhật.");
        await load({ soft: true });
        return true;
      } catch {
        showToast("err", "Lỗi mạng. Thử lại sau.");
        return false;
      } finally {
        setActing(null);
      }
    },
    [load, showToast]
  );

  const [selfUserId, setSelfUserId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && data?.ok && data?.user?.id) {
          setSelfUserId(Number(data.user.id));
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const amOwner = useMemo(() => {
    if (!group || selfUserId == null) return false;
    return group.ownerUserId === selfUserId;
  }, [group, selfUserId]);

  const amMemberOnly = useMemo(() => {
    if (!group || selfUserId == null) return false;
    return members.some(
      (m) => m.userId === selfUserId && m.role === "MEMBER" && m.status === "ACTIVE"
    );
  }, [group, members, selfUserId]);

  const inGroup = amOwner || amMemberOnly;

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-10">
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-surface px-6 py-16 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-foreground-muted" strokeWidth={1.75} />
          <p className="text-sm text-foreground-muted">Đang tải gói gia đình…</p>
        </div>
      </div>
    );
  }

  if (unauthorized) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-10">
        <div className="rounded-2xl border border-border bg-surface px-6 py-12 text-center">
          <LogIn className="mx-auto mb-3 h-8 w-8 text-foreground-muted" strokeWidth={1.75} />
          <h2 className="text-lg font-semibold text-foreground">Cần đăng nhập</h2>
          <p className="mt-2 text-sm text-foreground-muted">
            Đăng nhập để xem lời mời, tạo nhóm hoặc tham gia gói gia đình.
          </p>
          <Link
            href="/tai-khoan"
            className="mt-6 inline-flex items-center justify-center rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground"
          >
            Đăng nhập
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-6 pb-28">
      {toast ? (
        <div
          role="status"
          className={[
            "fixed bottom-20 left-1/2 z-50 max-w-sm -translate-x-1/2 rounded-xl border px-4 py-3 text-sm shadow-xl",
            toast.kind === "ok"
              ? "border-emerald-500/40 bg-emerald-950 text-emerald-50"
              : toast.kind === "err"
                ? "border-red-500/40 bg-red-950 text-red-50"
                : "border-border bg-surface text-foreground",
          ].join(" ")}
        >
          {toast.text}
        </div>
      ) : null}

      <div className="mb-1">
        <Link
          href="/tai-khoan"
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-foreground-muted transition hover:bg-white/5 hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} />
          Quay lại Tài khoản
        </Link>
      </div>

      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Gói gia đình</h1>
        <p className="mt-1 text-xs text-zinc-500">
          Chỉ chủ nhóm có key từ <span className="text-zinc-300">6 tháng trở lên</span> mới tạo và chia sẻ Pro.
          Thành viên nhận Pro kế thừa khi chủ nhóm còn đủ điều kiện.
        </p>
          <p className="mt-1 text-sm text-foreground-muted">
            Chia sẻ Pro trong nhóm. Tối đa {group?.maxMembers ?? 5} thành viên (không tính chủ nhóm).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load({ soft: true })}
          disabled={refreshing || acting != null}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface text-foreground hover:bg-surface-elevated disabled:opacity-50"
          aria-label="Làm mới"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} strokeWidth={1.75} />
        </button>
      </header>

      {error ? (
        <div className="flex items-start gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          <div className="min-w-0 flex-1">
            <p>{error}</p>
            <button
              type="button"
              className="mt-2 text-xs font-medium underline underline-offset-2"
              onClick={() => void load()}
            >
              Thử lại
            </button>
          </div>
        </div>
      ) : null}

      {/* Quyền Pro hiệu lực */}
      <section className="rounded-2xl border border-border bg-surface p-4">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Shield className="h-4 w-4 text-violet-400" strokeWidth={1.75} />
          Quyền Pro hiện tại
        </div>
        <p className="mt-2 text-[15px] font-semibold text-foreground">{accessLabel(access)}</p>
        {access?.source === "family" && !access.ownerHasPro ? (
          <p className="mt-1 text-xs text-amber-300">
            Chủ nhóm đang không còn Pro — quyền kế thừa tạm thời không hiệu lực.
          </p>
        ) : null}
        {access?.personalExpiresAt && access.source === "personal" && !access.isLifetime ? (
          <p className="mt-1 text-xs text-foreground-muted">
            Hết hạn cá nhân: {formatTime(access.personalExpiresAt)}
          </p>
        ) : null}
      </section>

      {/* Lời mời gửi tới tôi */}
      <section className="rounded-2xl border border-border bg-surface overflow-hidden">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Inbox className="h-4 w-4 text-foreground-muted" strokeWidth={1.75} />
          <h2 className="text-sm font-semibold text-foreground">Lời mời vào nhóm</h2>
          <span className="ml-auto text-xs text-foreground-muted">{pendingInvitesForMe.length}</span>
        </div>
        {pendingInvitesForMe.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-foreground-muted">Không có lời mời nào.</p>
        ) : (
          <ul className="divide-y divide-border">
            {pendingInvitesForMe.map((inv) => (
              <li key={inv.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">
                    Lời mời tham gia nhóm
                    {inv.username ? (
                      <span className="text-foreground-muted"> · chủ @{inv.username}</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-foreground-muted">
                    Gửi lúc {formatTime(inv.createdAt)}
                    {inv.expiresAt ? ` · hết hạn ${formatTime(inv.expiresAt)}` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={acting != null}
                    onClick={() =>
                      void postAction("respond_invite", {
                        membershipId: inv.id,
                        decision: "accept",
                      })
                    }
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 sm:flex-none"
                  >
                    {acting === "respond_invite" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                    Chấp nhận
                  </button>
                  <button
                    type="button"
                    disabled={acting != null}
                    onClick={() =>
                      void postAction("respond_invite", {
                        membershipId: inv.id,
                        decision: "reject",
                      })
                    }
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs font-semibold text-foreground disabled:opacity-50 sm:flex-none"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Từ chối
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Trong nhóm */}
      {inGroup && group ? (
        <section className="space-y-3">
          <div className="rounded-2xl border border-border bg-surface p-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-500/15 text-violet-300">
                <Users className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-foreground">{group.name}</h2>
                <p className="text-xs text-foreground-muted">
                  {activeMemberCount}/{group.maxMembers} thành viên · còn {slotsRemaining} chỗ
                  {amOwner ? " · Bạn là chủ nhóm" : " · Bạn là thành viên"}
                </p>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground">
              Thành viên
            </div>
            {members.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-foreground-muted">Chưa có thành viên.</p>
            ) : (
              <ul className="divide-y divide-border">
                {members.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-xs font-semibold text-foreground">
                      {(m.username || "?").slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {m.username || `User #${m.userId}`}
                        {m.role === "OWNER" ? (
                          <Crown className="ml-1 inline h-3.5 w-3.5 text-amber-400" strokeWidth={1.75} />
                        ) : null}
                      </p>
                      <p className="text-xs text-foreground-muted">
                        {roleLabel(m.role)}
                        {m.uid ? ` · UID ${m.uid}` : ""}
                      </p>
                    </div>
                    {amOwner && m.role === "MEMBER" ? (
                      removeTargetId === m.userId ? (
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={acting != null}
                            className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                            onClick={() =>
                              void postAction("remove_member", { targetUserId: m.userId }).then(
                                () => setRemoveTargetId(null)
                              )
                            }
                          >
                            Xác nhận
                          </button>
                          <button
                            type="button"
                            className="rounded-lg border border-border px-2 py-1 text-[11px] text-foreground"
                            onClick={() => setRemoveTargetId(null)}
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={acting != null}
                          className="rounded-lg border border-red-500/30 px-2 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/10 disabled:opacity-50"
                          onClick={() => setRemoveTargetId(m.userId)}
                        >
                          Xóa
                        </button>
                      )
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Owner: mời + duyệt yêu cầu */}
          {amOwner ? (
            <>
              <div className="rounded-2xl border border-border bg-surface p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
                  <UserPlus className="h-4 w-4" strokeWidth={1.75} />
                  Mời thành viên
                </h3>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={inviteTarget}
                    onChange={(e) => setInviteTarget(e.target.value)}
                    placeholder="Username hoặc UID"
                    autoComplete="off"
                    className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-foreground-subtle outline-none focus:border-violet-500/50"
                  />
                  <button
                    type="button"
                    disabled={acting != null || !inviteTarget.trim() || slotsRemaining <= 0}
                    onClick={async () => {
                      const ok = await postAction("invite", { target: inviteTarget.trim() });
                      if (ok) setInviteTarget("");
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {acting === "invite" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" strokeWidth={1.75} />
                    )}
                    Gửi lời mời
                  </button>
                </div>
                {slotsRemaining <= 0 ? (
                  <p className="mt-2 text-xs text-amber-300">Nhóm đã đủ chỗ. Xóa bớt thành viên để mời thêm.</p>
                ) : (
                  <p className="mt-2 text-xs text-foreground-muted">
                    Lời mời có hiệu lực 7 ngày. Sau khi bị từ chối, chờ 24 giờ mới mời lại được.
                  </p>
                )}
              </div>

              <div className="overflow-hidden rounded-2xl border border-border bg-surface">
                <div className="flex items-center gap-2 border-b border-border px-4 py-3">
                  <h3 className="text-sm font-semibold text-foreground">Yêu cầu tham gia</h3>
                  <span className="ml-auto text-xs text-foreground-muted">
                    {pendingRequestsForOwner.length}
                  </span>
                </div>
                {pendingRequestsForOwner.length === 0 ? (
                  <p className="px-4 py-6 text-center text-sm text-foreground-muted">
                    Không có yêu cầu chờ duyệt.
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {pendingRequestsForOwner.map((req) => (
                      <li
                        key={req.id}
                        className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground">
                            {req.username || `User #${req.userId}`}
                          </p>
                          <p className="text-xs text-foreground-muted">
                            {req.uid ? `UID ${req.uid} · ` : ""}
                            {formatTime(req.createdAt)}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={acting != null || slotsRemaining <= 0}
                            onClick={() =>
                              void postAction("respond_request", {
                                membershipId: req.id,
                                decision: "approve",
                              })
                            }
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 sm:flex-none"
                          >
                            <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Duyệt
                          </button>
                          <button
                            type="button"
                            disabled={acting != null}
                            onClick={() =>
                              void postAction("respond_request", {
                                membershipId: req.id,
                                decision: "reject",
                              })
                            }
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground disabled:opacity-50 sm:flex-none"
                          >
                            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Từ chối
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-2xl border border-red-500/25 bg-red-500/5 p-4">
                <h3 className="text-sm font-semibold text-red-200">Giải tán nhóm</h3>
                <p className="mt-1 text-xs text-foreground-muted">
                  Mọi thành viên mất quyền Pro kế thừa ngay. Thao tác không hoàn tác.
                </p>
                {!disbandConfirm ? (
                  <button
                    type="button"
                    disabled={acting != null}
                    onClick={() => setDisbandConfirm(true)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 px-3 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/10 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Giải tán nhóm
                  </button>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={acting != null}
                      onClick={() =>
                        void postAction("disband").then((ok) => {
                          if (ok) setDisbandConfirm(false);
                        })
                      }
                      className="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {acting === "disband" ? "Đang xử lý…" : "Xác nhận giải tán"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDisbandConfirm(false)}
                      className="rounded-lg border border-border px-3 py-2 text-xs text-foreground"
                    >
                      Hủy
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : null}

          {amMemberOnly ? (
            <div className="rounded-2xl border border-border bg-surface p-4">
              <h3 className="text-sm font-semibold text-foreground">Rời nhóm</h3>
              <p className="mt-1 text-xs text-foreground-muted">
                Sau khi rời, bạn mất Pro kế thừa từ chủ nhóm (trừ khi còn Pro cá nhân).
              </p>
              <button
                type="button"
                disabled={acting != null}
                onClick={() => void postAction("leave")}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-surface-elevated disabled:opacity-50"
              >
                {acting === "leave" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                Rời nhóm
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Ngoài nhóm: tạo nhóm hoặc xin vào */}
      {!inGroup ? (
        <section className="space-y-3">
          <div className="rounded-2xl border border-border bg-surface p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Crown className="h-4 w-4 text-amber-400" strokeWidth={1.75} />
              Tạo nhóm gia đình
            </h2>
            <p className="mt-1 text-xs text-foreground-muted">
              Cần đang có Pro cá nhân. Bạn sẽ là chủ nhóm và có thể mời tối đa 5 thành viên.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Tên nhóm"
                maxLength={80}
                autoComplete="off"
                className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-foreground-subtle outline-none focus:border-violet-500/50"
              />
              <button
                type="button"
                disabled={acting != null || !groupName.trim()}
                onClick={async () => {
                  const ok = await postAction("create_group", {
                    name: groupName.trim(),
                    maxMembers: 5,
                  });
                  if (ok) setGroupName("");
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {acting === "create_group" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Users className="h-4 w-4" strokeWidth={1.75} />
                )}
                Tạo nhóm
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-surface p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Send className="h-4 w-4" strokeWidth={1.75} />
              Xin tham gia nhóm
            </h2>
            <p className="mt-1 text-xs text-foreground-muted">
              Nhập username hoặc UID của chủ nhóm. Chủ nhóm sẽ duyệt hoặc từ chối.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={joinOwner}
                onChange={(e) => setJoinOwner(e.target.value)}
                placeholder="Username hoặc UID chủ nhóm"
                autoComplete="off"
                className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-foreground-subtle outline-none focus:border-violet-500/50"
              />
              <button
                type="button"
                disabled={acting != null || !joinOwner.trim()}
                onClick={async () => {
                  const ok = await postAction("request_join", { owner: joinOwner.trim() });
                  if (ok) setJoinOwner("");
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface-elevated px-4 py-2.5 text-sm font-semibold text-foreground disabled:opacity-50"
              >
                {acting === "request_join" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserPlus className="h-4 w-4" strokeWidth={1.75} />
                )}
                Gửi yêu cầu
              </button>
            </div>
          </div>

          {myOpenOutgoing.length > 0 ? (
            <div className="overflow-hidden rounded-2xl border border-border bg-surface">
              <div className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground">
                Đang chờ phản hồi
              </div>
              <ul className="divide-y divide-border">
                {myOpenOutgoing.map((row) => (
                  <li key={row.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-foreground">
                        {row.status === "INVITED"
                          ? `Đã mời ${row.username || `#${row.userId}`}`
                          : "Đã gửi yêu cầu tham gia"}
                      </p>
                      <p className="text-xs text-foreground-muted">{formatTime(row.createdAt)}</p>
                    </div>
                    <button
                      type="button"
                      disabled={acting != null}
                      onClick={() => void postAction("cancel", { membershipId: row.id })}
                      className="rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-medium text-foreground-muted hover:text-foreground disabled:opacity-50"
                    >
                      Hủy
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      <p className="px-1 text-center text-[11px] leading-relaxed text-foreground-subtle">
        Quyền Pro kế thừa chỉ còn khi chủ nhóm còn Pro và bạn vẫn trong nhóm. Rời nhóm hoặc bị xóa sẽ
        mất quyền kế thừa ngay.
      </p>
    </div>
  );
}
