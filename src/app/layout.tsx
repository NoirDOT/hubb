import type { Metadata } from "next";
import { Playfair_Display, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { Providers } from "@/components/providers";

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("http://localhost:3000"),
  title: "Quant Hub — Market Intelligence Terminal",
  description:
    "Quant Hub is a unified quantitative trading workspace: institutional-grade strategy backtesting (QuantForge), macroeconomic regime analysis (QuantMacro), AI-driven market intelligence (QuantMind), trade journaling (EdgeLog), and a self-improving research loop (QuantLoop).",
  keywords: ["Quant Hub", "trading", "backtesting", "algorithmic", "quantitative", "macro"],
  authors: [{ name: "Quant Hub Team" }],
  icons: {
    icon: "/quant-hub-icon.svg",
    apple: "/quant-hub-icon.svg",
  },
  openGraph: {
    title: "Quant Hub — Market Intelligence Terminal",
    description:
      "A unified quantitative trading workspace integrating strategy backtesting, macro regime analysis, AI market intelligence, trade journaling, and a self-improving research loop.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${playfair.variable} ${inter.variable} ${jetbrainsMono.variable} dark`}
    >
      <body className="antialiased bg-background text-foreground font-serif">
        <Providers>
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
