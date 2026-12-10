"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, CandlestickChart, FlaskConical, History, LayoutDashboard, NotebookPen, ScanSearch, TrendingUp } from "lucide-react";

const LINKS = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/scanner", label: "Scanner", icon: ScanSearch },
  { href: "/paper", label: "Paper", icon: NotebookPen },
  { href: "/options", label: "Options", icon: CandlestickChart },
  { href: "/oi-scan", label: "Max OI", icon: BarChart3 },
  { href: "/backtest", label: "Backtest", icon: FlaskConical },
  { href: "/history", label: "History", icon: History },
];

import { Suspense } from "react";

export function Nav() {
  return (
    <Suspense fallback={<NavBar path={null} />}>
      <ActiveNav />
    </Suspense>
  );
}

function ActiveNav() {
  return <NavBar path={usePathname()} />;
}

function NavBar({ path }: { path: string | null }) {
  const active = (href: string) => path != null && (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/80 backdrop-blur dark:border-slate-800 dark:bg-slate-950/80">
      <nav className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-4 py-2.5">
        <Link href="/" className="mr-4 flex items-center gap-2 font-semibold tracking-tight">
          <span className="grid size-7 place-items-center rounded-lg bg-emerald-600 text-white"><TrendingUp className="size-4" /></span>
          <span className="hidden sm:inline">SMA Swing</span>
        </Link>
        {LINKS.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition-colors ${
              active(href)
                ? "bg-emerald-50 font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <Icon className="size-4" />
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
