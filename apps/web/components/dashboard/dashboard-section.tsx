import { Suspense, type ReactNode } from "react";

interface DashboardSectionProps {
  /** Used for the heading's id, so it must be unique on the page. */
  readonly id: string;
  readonly title: string;
  /** Shown while the section's data loads. */
  readonly loadingLabel: string;
  readonly children: ReactNode;
}

/**
 * A titled part of the dashboard that streams in by itself: the heading is sent straight away
 * and the content follows when its own query finishes, so one slow read holds up nothing else.
 */
export function DashboardSection({ id, title, loadingLabel, children }: DashboardSectionProps) {
  const headingId = `${id}-heading`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="text-lg font-semibold">
        {title}
      </h2>
      <Suspense fallback={<LoadingNote label={loadingLabel} />}>{children}</Suspense>
    </section>
  );
}

/** A quiet placeholder, announced to screen readers. */
export function LoadingNote({ label }: { label: string }) {
  return (
    <p role="status" className="rounded-xl border border-stone-200 bg-white px-5 py-8 text-center text-stone-500">
      {label}
    </p>
  );
}
