import type { Metadata } from "next";
import { Playfair_Display, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { Providers } from "@/components/providers";

// Runs before first paint: put the saved theme class on <html> so the page
// never flashes the wrong mode, then let useTheme own it afterwards.
// Same key and same fallback rule as src/hooks/useTheme.ts — keep in sync.
const themeInitScript = `(function(){try{var t=localStorage.getItem("qm-theme");if(t!=="dark"&&t!=="light"){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}document.documentElement.classList.toggle("dark",t==="dark");}catch(e){}})();`;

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
    icon: [{ url: "/quant-hub-icon.svg", type: "image/svg+xml" }],
    shortcut: "/quant-hub-icon.svg",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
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
      className={`${playfair.variable} ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="antialiased bg-background text-foreground font-serif">
        <Providers>
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
