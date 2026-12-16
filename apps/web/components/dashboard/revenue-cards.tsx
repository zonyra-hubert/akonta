import { formatGhs } from "@akonta/ledger";
import type { PeriodKey } from "@/lib/dashboard/periods";
import type { RevenueChange } from "@/lib/dashboard/revenue-change";
import type { RevenueFigure } from "@/lib/dashboard/revenue-summary";

const PERIOD_COPY: Readonly<Record<PeriodKey, { readonly label: string; readonly before: string }>> = {
  today: { label: "Today", before: "this time yesterday" },
  week: { label: "This week", before: "this time last week" },
  month: { label: "This month", before: "this time last month" },
};

const CHANGE_COLOUR: Readonly<Record<RevenueChange["kind"], string>> = {
  up: "text-emerald-700",
  down: "text-red-700",
  same: "text-stone-500",
  "no-baseline": "text-stone-500",
};

/** Says the change in words, so it never depends on colour alone. */
function describeChange(change: RevenueChange, before: string): string {
  switch (change.kind) {
    case "no-baseline":
      return `No revenue by ${before}`;
    case "same":
      return `Same as ${before}`;
    case "up":
    case "down": {
      const amount = change.percent === 0 ? "Under 1%" : `${change.percent}%`;
      return `${amount} ${change.kind === "up" ? "more" : "less"} than ${before}`;
    }
  }
}

/** Revenue today, this week and this month, side by side. */
export function RevenueCards({ figures }: { figures: readonly RevenueFigure[] }) {
  return (
    <dl className="grid gap-4 sm:grid-cols-3">
      {figures.map(({ period, revenuePesewas, change }) => {
        const { label, before } = PERIOD_COPY[period];
        return (
          <div key={period} className="rounded-xl border border-stone-200 bg-white p-5">
            <dt className="text-sm font-medium text-stone-600">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatGhs(revenuePesewas)}</dd>
            <dd className={`mt-1 text-sm ${CHANGE_COLOUR[change.kind]}`}>{describeChange(change, before)}</dd>
          </div>
        );
      })}
    </dl>
  );
}
