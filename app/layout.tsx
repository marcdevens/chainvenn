import type { Metadata, Viewport } from "next";
import { Overpass } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

const overpass = Overpass({ variable: "--font-overpass", subsets: ["latin"], weight: ["400", "600", "800", "900"] });

export const metadata: Metadata = {
  metadataBase: new URL("https://chainvenn.marcdevens.com"),
  title: "ChainVenn: where regional chains overlap",
  description:
    "Pick two regional chains, like Wawa and Sheetz, and see on a map where their locations share territory and where they never meet.",
};

export const viewport: Viewport = { themeColor: "#eef2f4" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${overpass.variable} antialiased`}>
      <body className="min-h-dvh">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
