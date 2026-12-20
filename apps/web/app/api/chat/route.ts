import { getApiClient } from "@/lib/api/client";
import { getCurrentUser } from "@/lib/auth/session";
import { createChatHandler } from "@/lib/chat/chat-handler";

// Each answer can take as long as the agent's own deadline; give hosts that cap route time room.
export const maxDuration = 60;

const handleChat = createChatHandler({
  currentUser: getCurrentUser,
  apiFor: (userId) => getApiClient().forUser(userId),
});

/** useChat's endpoint: streams the finance agent's tool calls and answer. */
export async function POST(request: Request): Promise<Response> {
  return handleChat(request);
}
