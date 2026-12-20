import { describe, expect, it } from "vitest";
import {
  MAX_CHAT_TURNS,
  MAX_CHAT_TURN_LENGTH,
  chatRouteBodySchema,
  messageText,
  questionSchema,
  toChatTurns,
  type ChatRouteMessage,
} from "./conversation";

const user = (text: string): ChatRouteMessage => ({ role: "user", parts: [{ type: "text", text }] });
const assistant = (...parts: ChatRouteMessage["parts"]): ChatRouteMessage => ({ role: "assistant", parts });
const text = (value: string) => ({ type: "text", text: value });
const toolCard = { type: "dynamic-tool", toolName: "get_revenue", toolCallId: "t1", state: "output-available" };

describe("messageText", () => {
  it("joins text parts and ignores tool cards", () => {
    expect(messageText(assistant(text("Let me check."), toolCard, text(" GHS 330.00. ")))).toBe(
      "Let me check.\n\n GHS 330.00.",
    );
  });

  it("ignores text parts whose text is not a string", () => {
    expect(messageText(assistant({ type: "text", text: 42 }))).toBe("");
  });
});

describe("toChatTurns", () => {
  it("keeps an alternating conversation as plain text", () => {
    expect(toChatTurns([user("Hi"), assistant(text("Hello!")), user("Sales today?")])).toEqual([
      { role: "user", content: "Hi" },
      { role: "assistant", content: "Hello!" },
      { role: "user", content: "Sales today?" },
    ]);
  });

  it("drops system messages and answers that have no text", () => {
    const turns = toChatTurns([
      { role: "system", parts: [text("Be nice")] },
      user("Sales today?"),
      assistant(toolCard),
      user("And this week?"),
    ]);
    expect(turns).toEqual([{ role: "user", content: "And this week?" }]);
  });

  it("keeps only the later of two messages from the same side", () => {
    expect(toChatTurns([user("First"), user("Second")])).toEqual([{ role: "user", content: "Second" }]);
  });

  it("keeps the most recent turns, always starting with the owner", () => {
    const history: ChatRouteMessage[] = [];
    for (let i = 0; i < 15; i++) history.push(user(`Q${i}`), assistant(text(`A${i}`)));
    history.push(user("Last"));

    const turns = toChatTurns(history);
    expect(turns.length).toBeLessThanOrEqual(MAX_CHAT_TURNS);
    expect(turns[0]!.role).toBe("user");
    expect(turns.at(-1)).toEqual({ role: "user", content: "Last" });
    turns.forEach((turn, i) => expect(turn.role).toBe(i % 2 === 0 ? "user" : "assistant"));
  });

  it("shortens long earlier turns to the API's limit", () => {
    const long = "x".repeat(MAX_CHAT_TURN_LENGTH + 500);
    const [, answer] = toChatTurns([user("Explain"), assistant(text(long)), user("Thanks")]);
    expect(answer!.content).toHaveLength(MAX_CHAT_TURN_LENGTH);
    expect(answer!.content.endsWith("…")).toBe(true);
  });

  it("leaves the last turn alone, however long", () => {
    const long = "y".repeat(MAX_CHAT_TURN_LENGTH + 1);
    expect(toChatTurns([user(long)])).toEqual([{ role: "user", content: long }]);
  });

  it("returns nothing for a history without text", () => {
    expect(toChatTurns([assistant(toolCard)])).toEqual([]);
  });
});

describe("chatRouteBodySchema", () => {
  it("accepts useChat's messages, extra fields and all", () => {
    const body = { id: "chat_1", trigger: "submit-message", messages: [{ id: "m1", ...user("Hi"), metadata: {} }] };
    expect(chatRouteBodySchema.safeParse(body).success).toBe(true);
  });

  it.each([
    ["no messages", { messages: [] }],
    ["an unknown role", { messages: [{ role: "tool", parts: [] }] }],
    ["parts without a type", { messages: [{ role: "user", parts: [{ text: "Hi" }] }] }],
    ["too many messages", { messages: Array.from({ length: 201 }, () => user("Hi")) }],
  ])("rejects %s", (_label, body) => {
    expect(chatRouteBodySchema.safeParse(body).success).toBe(false);
  });
});

describe("questionSchema", () => {
  it("trims the question", () => {
    expect(questionSchema.parse("  Sales today?  ")).toBe("Sales today?");
  });

  it.each([
    ["blank", "   "],
    ["too long", "z".repeat(MAX_CHAT_TURN_LENGTH + 1)],
  ])("rejects a %s question", (_label, value) => {
    expect(questionSchema.safeParse(value).success).toBe(false);
  });
});
