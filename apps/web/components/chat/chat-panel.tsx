"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { decideAgentActionAction } from "@/app/dashboard/chat/actions";
import { MAX_CHAT_TURN_LENGTH } from "@/lib/chat/conversation";
import { DecideActionProvider } from "./action-decisions-context";
import { ChatMessage } from "./chat-message";

/** Questions an owner can tap to get started; each maps onto one of the agent's tools. */
export const SUGGESTED_QUESTIONS = [
  "How much did I make today?",
  "Who still owes me money?",
  "Compare this week's sales with last week.",
  "Remind whoever is most overdue to pay.",
] as const;

const transport = new DefaultChatTransport({ api: "/api/chat" });

/**
 * The chat with Akonta's finance agent. Tool cards appear as the agent checks the books, and the
 * answer follows once it is final. Changes it prepares (an invoice, a reminder) wait on an
 * approval card for the owner. The conversation lives in the browser only; refreshing starts a
 * new one.
 */
export function ChatPanel() {
  const { messages, sendMessage, status, stop, error, regenerate, clearError } = useChat({ transport });
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, status]);

  function ask(question: string) {
    const text = question.trim();
    if (text === "" || busy) return;
    if (error) clearError();
    void sendMessage({ text });
    setDraft("");
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    ask(draft);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter starts a new line, and nothing fires mid-composition (IMEs).
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      ask(draft);
    }
  }

  return (
    <section aria-label="Chat with Akonta" className="flex flex-col gap-4">
      {messages.length === 0 ? (
        <div className="flex flex-col gap-3 rounded-xl border border-dashed border-stone-300 p-5">
          <p className="text-stone-600">
            Ask about your sales, payments or invoices. Akonta checks your books before it answers, and shows you what it
            looked at. It can also prepare an invoice or a payment reminder, which only happens once you approve it.
          </p>
          <ul className="flex flex-wrap gap-2">
            {SUGGESTED_QUESTIONS.map((question) => (
              <li key={question}>
                <button
                  type="button"
                  onClick={() => ask(question)}
                  className="rounded-full border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 transition hover:border-emerald-600 hover:text-emerald-800"
                >
                  {question}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <DecideActionProvider value={decideAgentActionAction}>
          <ol aria-live="polite" aria-busy={busy} className="flex flex-col gap-5">
            {messages.map((message) => (
              <ChatMessage key={message.id} message={message} />
            ))}
          </ol>
        </DecideActionProvider>
      )}

      {status === "submitted" && (
        <p role="status" className="text-sm text-stone-500">
          Akonta is thinking…
        </p>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <span>{error.message || "Something went wrong. Please ask again."}</span>
          <button type="button" onClick={() => void regenerate()} className="font-medium underline underline-offset-2">
            Try again
          </button>
        </div>
      )}

      <div ref={endRef} />

      <form onSubmit={onSubmit} className="flex items-end gap-2">
        <label htmlFor="chat-question" className="sr-only">
          Your question
        </label>
        <textarea
          id="chat-question"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          maxLength={MAX_CHAT_TURN_LENGTH}
          placeholder="e.g. How much did I make this month?"
          className="min-h-11 flex-1 resize-y rounded-lg border border-stone-300 bg-white px-3 py-2 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
        />
        {busy ? (
          <button
            type="button"
            onClick={() => void stop()}
            className="rounded-lg border border-stone-300 bg-white px-4 py-2.5 font-medium text-stone-700 transition hover:bg-stone-50"
          >
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={draft.trim() === ""}
            className="rounded-lg bg-emerald-700 px-4 py-2.5 font-medium text-white transition hover:bg-emerald-800 disabled:opacity-50"
          >
            Ask
          </button>
        )}
      </form>
    </section>
  );
}
