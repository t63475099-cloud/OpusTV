import type { Metadata } from "next";
import FamilyPlanPanel from "@/components/family/FamilyPlanPanel";

export const metadata: Metadata = {
  title: "Gói gia đình | Tài khoản | OpusFilm",
  description:
    "Chia sẻ Pro với thành viên gia đình. Chỉ áp dụng với key kích hoạt từ 6 tháng trở lên.",
};

export default function TaiKhoanGoiGiaDinhPage() {
  return (
    <main className="min-h-[100dvh] bg-background text-foreground">
      <div className="mx-auto max-w-3xl px-4 py-8 sm:py-10">
        <FamilyPlanPanel />
        <p className="mt-6 text-center text-xs text-zinc-500">
          Gói gia đình đồng bộ với key{" "}
          <strong className="text-zinc-400">từ 6 tháng trở lên</strong> (6 Tháng, 1
          Năm, 3 Năm, 10 Năm, Vĩnh viễn). Mua / gia hạn tại{" "}
          <a href="/mua-key" className="text-violet-400 hover:underline">
            /mua-key
          </a>
          .
        </p>
      </div>
    </main>
  );
}
