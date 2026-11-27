"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/input";
import { bankApi, post } from "@/lib/api";
import { useBank } from "./bank-frame";
import { errorMessage } from "./bank-ui";
import type { BankCustomer } from "./bank-types";

export function ProfileView() {
  const bank = useBank();
  const profile = useQuery({ queryKey: ["bank-profile", bank.code], queryFn: () => bankApi<BankCustomer>(bank.code, "/profile") });
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const change = useMutation({
    mutationFn: () => bankApi(bank.code, "/profile/password", post({ old_password: oldPw, new_password: newPw })),
    onSuccess: () => {
      toast.success("Password changed");
      setOldPw("");
      setNewPw("");
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  if (profile.isLoading) return <Skeleton className="h-48" />;
  if (profile.isError || !profile.data) return <ErrorState message={errorMessage(profile.error)} />;
  const p = profile.data;
  const rows: [string, string][] = [
    ["Name", p.full_name],
    ["Customer ID", p.customer_id],
    ["Registered mobile", p.mobile],
    ["Email", p.email ?? "—"],
    ["KYC", p.kyc_status],
    ["Customer since", p.member_since ?? "—"],
  ];
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-2 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className="grid grid-cols-2">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Change password</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              change.mutate();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pw-old">Current password</Label>
              <Input id="pw-old" type="password" autoComplete="current-password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pw-new">New password</Label>
              <Input id="pw-new" type="password" autoComplete="new-password" minLength={8} value={newPw} onChange={(e) => setNewPw(e.target.value)} required />
              <p className="text-xs text-muted-foreground">At least 8 characters.</p>
            </div>
            <Button type="submit" disabled={change.isPending || newPw.length < 8}>
              Update password
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
