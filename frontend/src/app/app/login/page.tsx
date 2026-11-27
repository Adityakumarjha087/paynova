"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { OtpLogin } from "@/components/app/otp-login";

export default function LoginPage() {
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <div className="flex flex-col gap-6 pt-2">
      <div className="bg-hero relative overflow-hidden rounded-[1.75rem] p-6 text-white shadow-[0_24px_50px_-20px_rgb(11_110_98/0.7)]">
        <svg aria-hidden viewBox="0 0 120 120" className="animate-float absolute -right-4 -top-4 h-32 w-32 opacity-90">
          <path d="M60 8c3 19 11.5 27.5 30.5 30.5C71.5 41.5 63 50 60 69 57 50 48.5 41.5 29.5 38.5 48.5 35.5 57 27 60 8Z" fill="#ffd27a" />
          <circle cx="60" cy="38" r="5" fill="#fff" />
        </svg>
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">PayNova</p>
        <h1 className="mt-2 max-w-[14rem] text-2xl font-extrabold leading-tight tracking-tight">Welcome to PayNova</h1>
        <p className="mt-2 max-w-[17rem] text-sm text-white/85">Sign in or create an account with your mobile number. Your device is bound to this account for safety.</p>
      </div>
      <OtpLogin
        onDone={({ new_user }) => {
          qc.clear();
          router.replace(new_user ? "/app/onboarding" : "/app");
        }}
      />
      <div className="rounded-2xl border border-dashed border-border bg-card/60 p-3 text-xs text-muted-foreground">
        Demo users: <span className="font-mono">9876500001</span> (Riya, has money and history) or{" "}
        <span className="font-mono">9876500020</span> (Neha, bank accounts but no PayNova profile yet). OTP is always 123456.
      </div>
    </div>
  );
}
