"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { invoicePath } from "@/lib/auth/routes";
import type { Decision, DecisionOutcome } from "@/lib/chat/action-decisions";
import type { PendingProposal } from "@/lib/chat/tool-cards";
import { formatTime } from "@/lib/dates";
import { useDecideAction } from "./action-decisions-context";

const OUTCOME_STYLES: Readonly<Record<DecisionOutcome["status"], string>> = {
  done: "border-emerald-200 bg-emerald-50 text-emerald-900",
  declined: "border-stone-200 bg-stone-50 text-stone-700",
  not_done: "border-amber-200 bg-amber-50 text-amber-900",
  error: "border-red-200 bg-red-50 text-red-700",
};

/**
 * A change the assistant prepared, waiting for the owner. Nothing happens until they press
 * Approve; the card then shows what was done (or why not) in place of its buttons. Buttons are
 * disabled while a decision is on its way, and the API carries an action out at most once, so a
 * double tap cannot create two invoices.
 */
export function ActionApprovalCard({ proposal, now = new Date() }: { proposal: PendingProposal; now?: Date }) {
  const decide = useDecideAction();
  const [outcome, setOutcome] = useState<DecisionOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const expired = proposal.expiresAt <= now;
  const settled = outcome !== null && outcome.status !== "error";

  function send(decision: Decision) {
    startTransition(async () => {
      setOutcome(await decide(proposal.actionId, decision));
    });
  }

  return (
    <div
      role="group"
      aria-label="Waiting for your approval"
      className="flex flex-col gap-3 rounded-lg border border-emerald-300 bg-white px-3 py-3 text-sm shadow-sm"
      data-status={settled ? outcome.status : "awaiting"}
    >
      <div>
        <p className="font-medium text-stone-900">{settled ? "Your decision" : "Waiting for your approval"}</p>
        <p className="break-words text-stone-700">{proposal.summary}</p>
      </div>

      {outcome && (
        <p role="status" className={`rounded-md border px-2.5 py-1.5 ${OUTCOME_STYLES[outcome.status]}`}>
          {outcome.message}
          {outcome.status === "done" && outcome.invoiceId && (
            <>
              {" "}
              <Link href={invoicePath(outcome.invoiceId)} className="font-medium underline underline-offset-2">
                Open the invoice
              </Link>
            </>
          )}
        </p>
      )}

      {!settled && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => send("approve")}
            disabled={pending || expired}
            className="rounded-lg bg-emerald-700 px-3 py-1.5 font-medium text-white transition hover:bg-emerald-800 disabled:opacity-50"
          >
            {pending ? "Working…" : "Approve"}
          </button>
          <button
            type="button"
            onClick={() => send("decline")}
            disabled={pending}
            className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-medium text-stone-700 transition hover:bg-stone-50 disabled:opacity-50"
          >
            Decline
          </button>
          <span className="text-xs text-stone-500">
            {expired ? "This has expired. Ask again if you still want it." : `Approve by ${formatTime(proposal.expiresAt)}.`}
          </span>
        </div>
      )}
    </div>
  );
}
