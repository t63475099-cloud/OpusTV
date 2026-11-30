import type { Metadata } from "next";
import FamilyPlanPanel from "@/components/family/FamilyPlanPanel";

export const metadata: Metadata = {
  title: "Gói gia đình | Tài khoản | OpusFilm",
  description: "Chia sẻ Pro với thành viên trong nhóm.",
};

export default function TaiKhoanGoiGiaDinhPage() {
  return (
    <main className="min-h-[100dvh] bg-background text-foreground">
      <div className="mx-auto max-w-3xl px-4 py-8 sm:py-10">
        <FamilyPlanPanel />
      </div>
    </main>
  );
}
