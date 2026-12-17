import type { ReactNode } from "react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { DashboardNav, type DashboardTab } from "./dashboard-nav";

interface DashboardShellProps {
  /** The page's heading. */
  readonly title: string;
  readonly current: DashboardTab;
  readonly children: ReactNode;
}

/** The frame every signed-in page shares: heading, sign-out and navigation. */
export function DashboardShell({ title, current, children }: DashboardShellProps) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-10 px-6 py-10">
      <header className="flex flex-col gap-5">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium uppercase tracking-wide text-emerald-700">Akonta</p>
            <h1 className="text-2xl font-semibold break-words">{title}</h1>
          </div>
          <SignOutButton />
        </div>
        <DashboardNav current={current} />
      </header>
      {children}
    </main>
  );
}
