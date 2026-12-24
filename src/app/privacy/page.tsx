import type { Metadata } from "next";
import { LegalPage } from "@/components/layout/legal";

export const metadata: Metadata = { title: "Privacy notice" };

export default function Page() {
  return <LegalPage title="Privacy notice" text="privacyNotice" />;
}
