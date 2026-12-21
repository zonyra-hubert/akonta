import type { AgentToolCall } from "../agent-loop.js";
import { moneySchema } from "../money.js";
import { calendarDateSchema, isoDay } from "../periods.js";
import { CONSUMED, extractFigures, normalizeText, type Figure } from "./figures.js";

/**
 * Everything an answer may state: the figures the tools returned in this run, kept apart by kind
 * so a count of 3 can never vouch for "GHS 3.00".
 */
export interface Evidence {
  /** Exact amounts, in pesewas. */
  readonly amounts: ReadonlySet<number>;
  /** Counts, days overdue and the length of each list. */
  readonly numbers: ReadonlySet<number>;
  /** Calendar days, "2026-12-18". */
  readonly days: ReadonlySet<string>;
  /** Times of day in Ghana, in minutes since midnight. */
  readonly minutesOfDay: ReadonlySet<number>;
  /**
   * Text from the books that contains digits ("INV-0001", "Shop 24"), normalized, longest first.
   * It may be quoted word for word, but its digits vouch for nothing else.
   */
  readonly quotes: readonly string[];
  /** Figures in the owner's latest question. They prove nothing, but an answer may deny them. */
  readonly asked: readonly Figure[];
  /** True once any tool succeeded, so the books were actually looked at. */
  readonly checkedBooks: boolean;
}

export interface EvidenceInput {
  readonly toolCalls: readonly Pick<AgentToolCall, "result">[];
  /** The moment the run is pinned to: the model is told today's date, so it may repeat it. */
  readonly now: Date;
  /** Names the server put in the prompt, such as the business's own. */
  readonly names?: readonly string[];
  /** The owner's latest question. */
  readonly question?: string;
}

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const ROLLING_PERIOD = /^last_(\d+)_days$/;

/**
 * Collects the evidence of a run. Only validated output of successful calls counts. A tool's
 * input is the model's own words, so searching for "GHS 5,000" proves nothing about GHS 5,000.
 */
export function collectEvidence({ toolCalls, now, names = [], question = "" }: EvidenceInput): Evidence {
  const found = { amounts: new Set<number>(), numbers: new Set<number>(), days: new Set([isoDay(now)]), minutesOfDay: new Set<number>() };
  const texts = new Set<string>(names);
  let checkedBooks = false;

  for (const { result } of toolCalls) {
    if (!result.ok) continue;
    checkedBooks = true;
    visit(result.output);
  }
  return { ...found, quotes: quotable(texts), asked: extractFigures(normalizeText(question)), checkedBooks };

  function visit(value: unknown): void {
    if (typeof value === "number") found.numbers.add(value);
    else if (typeof value === "string") visitText(value);
    else if (Array.isArray(value)) {
      found.numbers.add(value.length);
      value.forEach(visit);
    } else if (typeof value === "object" && value !== null) {
      const amount = moneySchema.safeParse(value);
      if (amount.success) found.amounts.add(amount.data.pesewas);
      else Object.values(value).forEach(visit);
    }
  }

  function visitText(text: string): void {
    if (calendarDateSchema.safeParse(text).success) {
      found.days.add(text);
      return;
    }
    if (ISO_DATETIME.test(text)) {
      // Ghana keeps GMT all year, so the UTC clock is the owner's clock.
      const instant = new Date(text);
      found.days.add(isoDay(instant));
      found.minutesOfDay.add(instant.getUTCHours() * 60 + instant.getUTCMinutes());
    }
    const days = ROLLING_PERIOD.exec(text)?.[1];
    if (days !== undefined) {
      texts.add(`last ${days} days`);
      texts.add(`past ${days} days`);
    }
    texts.add(text);
  }
}

/**
 * Keeps the texts worth protecting: those with digits in them. Text that is nothing but a figure
 * is dropped, or an invoice described as "GHS 9,999" would let the agent claim GHS 9,999.
 */
function quotable(texts: Iterable<string>): string[] {
  return [...texts]
    .map((text) => normalizeText(text).trim())
    .filter((text) => /\p{N}/u.test(text) && !isOnlyFigures(text))
    .sort((a, b) => b.length - a.length);
}

function isOnlyFigures(text: string): boolean {
  let rest = text;
  for (const figure of extractFigures(text)) {
    // A reference is a name, not a claim about money or counts.
    if (figure.kind === "other" && figure.what === "reference") return false;
    rest = rest.replace(figure.text, CONSUMED);
  }
  return !/\p{L}/u.test(rest);
}
