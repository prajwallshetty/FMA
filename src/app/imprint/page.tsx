import type { Metadata } from "next";
import { LegalPage } from "@/components/layout/legal";

export const metadata: Metadata = { title: "Imprint" };

export default function Page() {
  return <LegalPage title="Imprint" text="imprint" />;
}
