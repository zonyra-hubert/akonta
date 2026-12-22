import type { UIMessage } from "ai";
import { pendingProposal } from "@/lib/chat/tool-cards";
import { ActionApprovalCard } from "./action-approval-card";
import { ToolCallCard } from "./tool-call-card";

/**
 * One message in the chat: the owner's question on the right; the assistant's tool cards, in the
 * order it used them, then its answer, on the left. A change the assistant prepared gets an
 * approval card under its tool card. Parts the chat does not use are skipped.
 */
export function ChatMessage({ message }: { message: UIMessage }) {
  const fromOwner = message.role === "user";
  return (
    <li className={`flex flex-col gap-2 ${fromOwner ? "items-end" : "items-start"}`}>
      <span className="sr-only">{fromOwner ? "You said:" : "Akonta said:"}</span>
      {message.parts.map((part, i) => {
        if (part.type === "text") {
          if (part.text.trim() === "") return null;
          return (
            <p
              key={i}
              className={`max-w-[85%] rounded-2xl px-4 py-2.5 whitespace-pre-wrap break-words ${
                fromOwner ? "bg-emerald-700 text-white" : "bg-white text-stone-900 ring-1 ring-stone-200"
              }`}
            >
              {part.text}
            </p>
          );
        }
        if (part.type === "dynamic-tool") {
          const proposal = pendingProposal(part);
          return (
            <div key={part.toolCallId} className="flex w-full max-w-[85%] flex-col gap-2">
              <ToolCallCard call={part} />
              {proposal && <ActionApprovalCard proposal={proposal} />}
            </div>
          );
        }
        return null;
      })}
    </li>
  );
}
