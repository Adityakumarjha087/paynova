"use client";

import { Label, Select } from "@/components/ui/input";
import { rupees } from "@/lib/format";
import type { Me } from "@/lib/types";

export function AccountPicker({ me, value, onChange, allowWallet = false, label = "Pay from" }: {
  me: Me;
  value: string;
  onChange: (v: string) => void;
  allowWallet?: boolean;
  label?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="pay-from">{label}</Label>
      <Select id="pay-from" value={value} onChange={(e) => onChange(e.target.value)}>
        {me.linked_accounts.map((la) => (
          <option key={la.id} value={la.id} disabled={!la.pin_set}>
            {la.account.bank_name} {la.account.masked_number}{la.is_primary ? " (primary)" : ""}{!la.pin_set ? " — set PIN first" : ""}
          </option>
        ))}
        {allowWallet && <option value="wallet">PayNova Balance ({rupees(me.wallet.balance_paise)})</option>}
      </Select>
    </div>
  );
}
