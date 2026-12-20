import { describeToolCall, type ToolCallState, type ToolCardStatus } from "@/lib/chat/tool-cards";

const STATUS_STYLES: Readonly<Record<ToolCardStatus, { readonly icon: string; readonly label: string; readonly className: string }>> = {
  running: { icon: "…", label: "In progress", className: "border-stone-200 bg-stone-50 text-stone-600" },
  done: { icon: "✓", label: "Done", className: "border-emerald-200 bg-emerald-50 text-emerald-900" },
  failed: { icon: "!", label: "Could not check", className: "border-amber-200 bg-amber-50 text-amber-900" },
};

/**
 * One thing the assistant looked up, shown while it works and kept afterwards, so the owner can
 * see where an answer's figures came from.
 */
export function ToolCallCard({ call }: { call: ToolCallState }) {
  const { status, title, detail } = describeToolCall(call);
  const style = STATUS_STYLES[status];
  return (
    <div
      className={`flex items-start gap-3 rounded-lg border px-3 py-2 text-sm ${style.className}`}
      aria-busy={status === "running" || undefined}
      data-status={status}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-white/70 text-xs font-semibold ${status === "running" ? "animate-pulse" : ""}`}
      >
        {style.icon}
      </span>
      <div className="min-w-0">
        <p className="font-medium break-words">
          <span className="sr-only">{style.label}: </span>
          {title}
        </p>
        {detail && <p className="break-words opacity-80">{detail}</p>}
      </div>
    </div>
  );
}
