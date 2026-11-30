"use client";

import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import FamilyPlanPanel from "@/components/family/FamilyPlanPanel";

export default function GoiGiaDinhPage() {
  return (
    <div className="min-h-[100dvh] bg-background text-foreground">
      <div className="sticky top-0 z-20 border-b border-border bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-2xl items-center gap-2 px-3">
          <Link
            href="/cai-dat?tab=account"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-surface text-foreground hover:bg-surface-elevated"
            aria-label="Quay lại Cài đặt"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={1.75} />
          </Link>
          <span className="text-sm font-medium text-foreground-muted">Cài đặt · Tài khoản</span>
        </div>
      </div>
      <FamilyPlanPanel />
    </div>
  );
}
