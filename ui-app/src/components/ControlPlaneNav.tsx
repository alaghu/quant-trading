"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS = [
  { href: "/cdx", label: "CDX", desc: "Discovery" },
  { href: "/strategy", label: "STG", desc: "Gates & Lockbox" },
  { href: "/execution", label: "EXE", desc: "Paper Runners" },
] as const;

export function ControlPlaneNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Control plane modules"
      className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/90 p-1"
    >
      <Link
        href="/"
        className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
          pathname === "/"
            ? "bg-slate-800 text-slate-100"
            : "text-slate-400 hover:text-slate-200"
        }`}
      >
        Feed
      </Link>
      {NAV_ITEMS.map((item) => {
        const active =
          pathname === item.href ||
          (item.href === "/execution" && pathname.startsWith("/paper"));
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
              active
                ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
                : "text-slate-300 hover:bg-slate-800/70"
            }`}
          >
            <span className="font-mono">{item.label}</span>
            <span className="hidden text-[11px] font-normal text-slate-400 sm:inline">
              {item.desc}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
