import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ShapeOutput, ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { DateRange, PaystackReadClient } from "../client.js";
import type { PaystackMode } from "../config.js";
import { MAX_PAGE_SIZE } from "../schemas.js";
import { errorResult, jsonResult } from "../results.js";

/** What every tool needs: the Paystack client and whether it reads test or live data. */
export interface ToolContext {
  readonly client: PaystackReadClient;
  readonly mode: PaystackMode;
}

/**
 * Every tool here only reads. The hints let clients (Claude Desktop included) skip confirmation
 * prompts for these calls and show users that nothing will change.
 */
export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** A day ("2026-12-01") or a moment ("2026-12-01T09:30:00Z"); Ghana time is UTC. */
const dateInput = z
  .string()
  .trim()
  .refine((value) => DATE_ONLY.test(value) || z.iso.datetime({ offset: true }).safeParse(value).success, {
    message: "must be a date (YYYY-MM-DD) or an ISO-8601 date-time",
  })
  .refine((value) => !Number.isNaN(new Date(value).getTime()), "is not a real date");

export const periodInput = {
  from: dateInput.optional().describe("Start of the period, inclusive: YYYY-MM-DD or an ISO-8601 date-time (UTC, which is Ghana time)."),
  to: dateInput
    .optional()
    .describe("End of the period, inclusive: a bare date covers that whole day. YYYY-MM-DD or an ISO-8601 date-time."),
};

export const pageInput = {
  page: z.number().int().min(1).max(10_000).default(1).describe("Page number, starting at 1."),
  perPage: z.number().int().min(1).max(MAX_PAGE_SIZE).default(20).describe(`Rows per page, 1 to ${MAX_PAGE_SIZE}.`),
};

/** A model-facing amount in major units (e.g. 250 or 250.5 for GHS 250.50), at most two decimals. */
export const majorAmountInput = z
  .number()
  .positive()
  .max(21_474_836.47)
  // 19.99 * 100 is 1998.9999999999998, so allow float noise but not a real third decimal.
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: "must have at most two decimal places",
  });

/** Converts a major-unit amount checked by {@link majorAmountInput} to whole minor units, exactly. */
export function toMinorUnits(major: number): number {
  return Math.round(major * 100);
}

/** Turns tool period strings into dates; a bare `to` date runs to the end of that day. */
export function parsePeriod(from?: string, to?: string): DateRange {
  const range = {
    from: from === undefined ? undefined : new Date(from),
    to: to === undefined ? undefined : new Date(DATE_ONLY.test(to) ? `${to}T23:59:59.999Z` : to),
  };
  if (range.from && range.to && range.from.getTime() > range.to.getTime()) {
    throw new RangeError("The period starts after it ends: check from and to.");
  }
  return range;
}

/** Paging facts every list result carries, so the model knows when it has not seen everything. */
export function pageSummary(page: { page: number; pageCount: number; total: number | null }, shown: number) {
  return {
    page: page.page,
    pageCount: page.pageCount,
    total: page.total,
    shown,
    hasMore: page.page < page.pageCount,
  };
}

type ToolHandler<Args> = (args: Args) => Promise<Record<string, unknown>>;

/**
 * Registers a read-only tool. The handler returns plain data; every failure (bad input past the
 * schema, Paystack errors, anything unexpected) becomes a safe error result instead of a protocol
 * error, so the model can explain it or try again.
 */
export function registerReadTool<Shape extends ZodRawShapeCompat>(
  server: McpServer,
  name: string,
  config: { title: string; description: string; inputSchema: Shape },
  handler: ToolHandler<ShapeOutput<Shape>>,
): void {
  const callback = async (args: ShapeOutput<Shape>): Promise<CallToolResult> => {
    try {
      return jsonResult(await handler(args));
    } catch (error) {
      return errorResult(error);
    }
  };
  // The SDK's callback type is conditional on the shape, which TypeScript cannot resolve while
  // Shape is still generic; for any concrete shape it is exactly the function above.
  server.registerTool(
    name,
    { ...config, annotations: { title: config.title, ...READ_ONLY } },
    callback as unknown as ToolCallback<Shape>,
  );
}
