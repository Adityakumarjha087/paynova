"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { OtpLogin } from "@/components/app/otp-login";

export default function LoginPage() {
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <div className="flex flex-col gap-6 pt-6">
      <div>
        <h1 className="text-2xl font-bold">Welcome to PayNova</h1>
        <p className="mt-1 text-sm text-muted-foreground">Sign in or create an account with your mobile number. Your device is bound to this account for safety.</p>
      </div>
      <OtpLogin
        onDone={({ new_user }) => {
          qc.clear();
          router.replace(new_user ? "/app/onboarding" : "/app");
        }}
      />
      <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
        Demo users: <span className="font-mono">9876500001</span> (Riya, has money and history) or{" "}
        <span className="font-mono">9876500020</span> (Neha, bank accounts but no PayNova profile yet). OTP is always 123456.
      </div>
    </div>
  );
}
