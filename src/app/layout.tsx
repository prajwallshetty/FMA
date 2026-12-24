import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, Public_Sans } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";

const publicSans = Public_Sans({ variable: "--font-public-sans", subsets: ["latin"] });
const jakarta = Plus_Jakarta_Sans({ variable: "--font-jakarta", subsets: ["latin"], weight: ["600", "700", "800"] });

export const metadata: Metadata = {
  title: { default: "Find Me Accommodation", template: "%s · Find Me Accommodation" },
  description: "Find Me Accommodation — student accommodation, rent, cleaning, maintenance and contracts in one place.",
  applicationName: "Find Me Accommodation",
  icons: { icon: [{ url: "/brand/fma-mark.svg", type: "image/svg+xml" }] },
};

export const viewport: Viewport = {
  themeColor: "#10102F",
  // The mobile shell is edge-to-edge, so the bottom bar needs the safe area.
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${publicSans.variable} ${jakarta.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        {children}
        <Toaster
          position="top-right"
          richColors
          closeButton
          toastOptions={{ className: "rounded-2xl!", style: { fontFamily: "var(--font-public-sans)" } }}
        />
      </body>
    </html>
  );
}
