import type { Account, Txn } from "@/lib/types";

export interface BankInfo {
  code: string;
  name: string;
  short_name: string;
  theme: string;
  tagline: string;
  ifsc_prefix: string;
}

export interface BankCustomer {
  id: string;
  customer_id: string;
  full_name: string;
  mobile: string;
  email: string | null;
  kyc_status: string;
  bank_code: string;
  member_since?: string;
}

export interface BankMe {
  customer: BankCustomer;
  accounts: (Account & { balance_paise: number; daily_limit_paise: number })[];
  recent: Txn[];
}

export interface StatementLine {
  id: string;
  date: string;
  narration: string;
  kind: string;
  utr: string | null;
  mode: string;
  channel: string | null;
  counterparty: string | null;
  txn_id: string | null;
  debit_paise: number;
  credit_paise: number;
  balance_paise: number;
}

export interface Beneficiary {
  id: string;
  name: string;
  nickname: string | null;
  account_number: string;
  ifsc: string;
  active_after: string;
  cooling: boolean;
  cooling_limit_paise: number | null;
}

export interface DebitCardInfo {
  id: string;
  masked: string;
  expiry: string;
  network: string;
  status: string;
  atm_limit_paise: number;
  pos_limit_paise: number;
  online_enabled: boolean;
  account: string;
}

export interface UpiLink {
  account: Account;
  upi_enabled: boolean;
  apps: { app: string; vpas: string[]; linked_at: string; pin_set: boolean }[];
}
