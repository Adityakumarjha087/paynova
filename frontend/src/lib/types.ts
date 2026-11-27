export interface Account {
  id: string;
  bank_code: string;
  bank_name: string;
  account_number: string;
  masked_number: string;
  ifsc: string;
  type: string;
  label: string;
  status: "active" | "frozen" | "closed";
  upi_enabled: boolean;
  holder: string | null;
  balance_paise?: number;
  daily_limit_paise?: number;
  linked?: boolean;
}

export interface LinkedAccount {
  id: string;
  is_primary: boolean;
  pin_set: boolean;
  pin_locked_until: string | null;
  account: Account;
}

export interface Vpa {
  id: string;
  handle: string;
  is_primary: boolean;
  is_mobile: boolean;
  status: string;
}

export interface Me {
  id: string;
  mobile: string;
  full_name: string | null;
  is_merchant: boolean;
  vpas: Vpa[];
  linked_accounts: LinkedAccount[];
  wallet: { id: string; balance_paise: number };
  onboarded: boolean;
}

export type TxnStatus = "INITIATED" | "DEBITED" | "CREDITED" | "SUCCESS" | "FAILED" | "REVERSED";

export interface Txn {
  id: string;
  utr: string;
  rrn: string;
  type: string;
  channel: string;
  status: TxnStatus;
  amount_paise: number;
  note: string | null;
  category: string | null;
  direction: "debit" | "credit" | null;
  payer_name: string | null;
  payer_vpa: string | null;
  payee_name: string | null;
  payee_vpa: string | null;
  payer_bank: string | null;
  payee_bank: string | null;
  failure_code: string | null;
  failure_reason: string | null;
  risk_score: number;
  latency_ms: number | null;
  created_at: string;
  completed_at: string | null;
  events?: { status: string; detail: string; at: string }[];
  dispute?: Dispute | null;
}

export interface Dispute {
  id: string;
  txn_id: string;
  reason: string;
  description: string;
  status: string;
  resolution_note: string | null;
  created_at: string;
  resolved_at: string | null;
  txn?: Txn;
}

export interface Collect {
  id: string;
  requester_vpa: string;
  requester_name: string;
  payer_vpa: string;
  payer_name: string;
  amount_paise: number;
  note: string | null;
  status: "PENDING" | "APPROVED" | "DECLINED" | "EXPIRED";
  split_group: string | null;
  txn_id: string | null;
  expires_at: string;
  created_at: string;
}

export interface Mandate {
  id: string;
  payee_vpa: string;
  payee_name: string;
  amount_paise: number;
  frequency: string;
  note: string | null;
  status: string;
  next_run_at: string;
  runs: number;
  last_status: string | null;
}

export interface Notification {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  created_at: string;
}

export interface Resolved {
  name: string;
  vpa: string | null;
  bank_code: string;
  masked_account: string | null;
  is_merchant: boolean;
  is_self: boolean;
  blocked: boolean;
  risk: { score: number; level: "low" | "medium" | "high"; reasons: string[] };
}

export interface Bank {
  code: string;
  name: string;
  short_name: string;
  theme: string;
  tagline?: string;
  ifsc_prefix?: string;
}

export interface OtpChallenge {
  challenge_id: string;
  expires_at: string;
  dev_otp?: string;
  mobile_hint?: string;
}

export interface Limits {
  per_txn_limit_paise: number;
  daily_limit_paise: number;
  daily_used_paise: number;
  daily_txn_count_limit: number;
  daily_txn_count: number;
  new_device_limit_paise: number;
  new_device_cooling_until: string | null;
  wallet_txn_limit_paise: number;
  wallet_max_balance_paise: number;
}

export interface GatewayOrder {
  id: string;
  amount: number;
  amount_paid: number;
  amount_due: number;
  currency: string;
  receipt: string | null;
  status: string;
  attempts: number;
  notes: Record<string, string>;
  purpose: string;
  created_at: number;
}

export interface GatewayPayment {
  id: string;
  order_id?: string;
  amount: number;
  status: string;
  method: string;
  flow: string | null;
  amount_refunded: number;
  vpa: string | null;
  card_last4: string | null;
  bank: string | null;
  error_code: string | null;
  error_description: string | null;
  created_at: number;
  captured_at: number | null;
  signature?: string;
  bank_redirect?: string;
}
