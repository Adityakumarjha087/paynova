"use client";

import { StaffShell } from "@/components/staff/staff-shell";

export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return <StaffShell requireAdmin>{children}</StaffShell>;
}
