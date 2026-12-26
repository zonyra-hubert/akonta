import { vi } from "vitest";

/** A fetch Response carrying `body` as JSON. */
export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A fetch double that records each call and answers with whatever `respond` returns for its URL. */
export function fakeFetch(respond: (url: URL) => Response | Promise<Response>) {
  return vi.fn<typeof fetch>(async (input) => respond(new URL(String(input))));
}

/** The URL and init of the `index`th call made to a {@link fakeFetch}. */
export function callAt(fetchMock: ReturnType<typeof fakeFetch>, index = 0): { url: URL; init: RequestInit } {
  const call = fetchMock.mock.calls[index];
  if (!call) throw new Error(`fetch was not called ${index + 1} time(s)`);
  return { url: new URL(String(call[0])), init: call[1] ?? {} };
}
