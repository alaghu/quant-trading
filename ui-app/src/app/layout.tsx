import { ControlPlaneNav } from "@/components/ControlPlaneNav";
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Quant Trading UI — Scan & Paper",
  description: "Read-only pattern scan explorer and paper runner monitor (2024–2025 IS; 2026+ sealed).",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 pt-4"><span className="font-mono text-xs text-slate-400">MATH TO MONEY · CONTROL PLANE</span><ControlPlaneNav /></div>{children}</body>
    </html>
  );
}
