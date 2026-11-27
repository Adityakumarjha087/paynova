import type { Metadata } from "next";
import { MerchantConsole } from "@/components/merchant/console";

export const metadata: Metadata = { title: "Merchant console" };

export default function MerchantPage() {
  return <MerchantConsole />;
}
