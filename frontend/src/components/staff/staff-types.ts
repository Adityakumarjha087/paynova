import type { Account, Dispute, Txn } from "@/lib/types";

export interface StaffMe {
  id: string;
  email: string;
  full_name: string;
  role: "bank_staff" | "platform_admin";
  bank_code: string | null;
  bank_name: string | null;
}

export interface StaffCustomerRow {
  id: string;
  customer_id: string;
  full_name: string;
  mobile: string;
  email: string | null;
  kyc_status: string;
  bank_code: string;
  accounts: number;
  total_balance_paise: number;
  frozen: boolean;
}

export interface StaffCustomerDetail {
  customer: Omit<StaffCustomerRow, "accounts" | "total_balance_paise" | "frozen">;
  accounts: (Account & { balance_paise: number })[];
  recent: Txn[];
}

export interface AuditRow {
  id: string;
  actor_kind: string;
  actor_id: string | null;
  action: string;
  target: string | null;
  meta: Record<string, unknown>;
  ip: string | null;
  created_at: string;
}

export type StaffDispute = Dispute & { txn: Txn };
