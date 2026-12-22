import type { ReactNode } from "react";
import { HostShell } from "@/components/host-shell";
import { requireHost } from "@/lib/auth-server";

export default async function HostLayout({ children }: { children: ReactNode }) {
  const user = await requireHost("/host");
  return (
    <HostShell user={{ id: user.id, email: user.email, fullName: user.fullName, role: user.role }}>
      {children}
    </HostShell>
  );
}
