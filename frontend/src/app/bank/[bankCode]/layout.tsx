import { BankFrame } from "@/components/bank/bank-frame";

export default function BankLayout({ children }: { children: React.ReactNode }) {
  return <BankFrame>{children}</BankFrame>;
}
