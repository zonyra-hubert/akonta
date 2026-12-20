import type { Metadata } from "next";
import { ChatPanel } from "@/components/chat/chat-panel";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { requireBusinessUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Ask · Akonta" };

export default async function ChatPage() {
  await requireBusinessUser();
  return (
    <DashboardShell title="Ask Akonta" current="chat">
      <ChatPanel />
    </DashboardShell>
  );
}
