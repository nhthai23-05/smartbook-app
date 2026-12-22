import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth-server";

export const dynamic = "force-dynamic";

/** Host requests are worked on together with the property submissions, on the Chỗ nghỉ page. */
export default async function AdminHostRequestsPage() {
  await requireRole("admin", "/admin/host-requests");
  redirect("/admin/properties#yeu-cau-host");
}
