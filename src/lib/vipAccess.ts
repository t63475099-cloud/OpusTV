"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isVipActive } from "@/lib/vipCatalog";

export type VipAccessSource = "none" | "personal" | "family";

interface VipAccessState {
  isLifetime: boolean;
  vipExpiresAt: number | null;
  coins: number;
  /** Pro hiệu lực từ server (cá nhân hoặc gia đình). */
  effectiveHasVip: boolean;
  source: VipAccessSource;
  familyOwnerUsername: string | null;
  setFromServer: (p: {
    isLifetime?: boolean;
    vipExpiresAt?: number | string | null;
    coins?: number;
    hasVip?: boolean;
    source?: VipAccessSource;
    familyOwnerUsername?: string | null;
  }) => void;
  /** true nếu Pro cá nhân local HOẶC effectiveHasVip từ server (family). */
  hasVip: () => boolean;
}

function parseExp(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

export const useVipAccess = create<VipAccessState>()(
  persist(
    (set, get) => ({
      isLifetime: false,
      vipExpiresAt: null,
      coins: 0,
      effectiveHasVip: false,
      source: "none",
      familyOwnerUsername: null,
      setFromServer: (p) =>
        set((state) => {
          const isLifetime =
            p.isLifetime !== undefined ? Boolean(p.isLifetime) : state.isLifetime;
          const vipExpiresAt =
            p.vipExpiresAt !== undefined
              ? parseExp(p.vipExpiresAt)
              : state.vipExpiresAt;
          const coins =
            typeof p.coins === "number" ? p.coins : state.coins;
          const personal = isVipActive({ isLifetime, expiresAtMs: vipExpiresAt });
          const effectiveHasVip =
            typeof p.hasVip === "boolean"
              ? p.hasVip
              : personal || state.effectiveHasVip;
          const source =
            p.source ??
            (effectiveHasVip
              ? personal
                ? "personal"
                : state.source === "family"
                  ? "family"
                  : "personal"
              : "none");
          return {
            isLifetime,
            vipExpiresAt,
            coins,
            effectiveHasVip,
            source,
            familyOwnerUsername:
              p.familyOwnerUsername !== undefined
                ? p.familyOwnerUsername
                : state.familyOwnerUsername,
          };
        }),
      hasVip: () => {
        const s = get();
        if (s.effectiveHasVip) return true;
        return isVipActive({
          isLifetime: s.isLifetime,
          expiresAtMs: s.vipExpiresAt,
        });
      },
    }),
    {
      name: "opus-vip-access",
      partialize: (s) => ({
        isLifetime: s.isLifetime,
        vipExpiresAt: s.vipExpiresAt,
        coins: s.coins,
        effectiveHasVip: s.effectiveHasVip,
        source: s.source,
        familyOwnerUsername: s.familyOwnerUsername,
      }),
    }
  )
);
