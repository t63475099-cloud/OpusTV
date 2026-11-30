import { redirect } from "next/navigation";

/** Redirect legacy path → trong tài khoản */
export default function GoiGiaDinhRedirectPage() {
  redirect("/tai-khoan/goi-gia-dinh");
}
