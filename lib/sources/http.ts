export const USER_AGENT = "Mozilla/5.0 (compatible; onursenture.com-sync/2.0)";
// Keep one slow upstream from eating the whole sync request.
const TIMEOUT_MS = 10_000;

// A non-2xx response. Callers that expect a status (a 404 feed) can check it.
export class HttpError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`${url} returned ${status}`);
    this.name = "HttpError";
  }
}

// Later inits win. Accepts every HeadersInit form: plain objects, Headers
// instances and [name, value] tuples (a spread drops the last two).
function mergeHeaders(...inits: (HeadersInit | undefined)[]): Headers {
  const headers = new Headers();
  for (const init of inits) {
    if (init) new Headers(init).forEach((value, name) => headers.set(name, value));
  }
  return headers;
}

const CHALLENGE_TEXT = "answered with a bot challenge";

// A bot challenge instead of the page: AWS WAF answers a script with an empty
// 202 and an x-amzn-waf-action header (Goodreads' profile, from 2026-12-14),
// Cloudflare with a 403 and a cf-mitigated header (tiyatrolar.com.tr, same
// day). It is an answer, so fetchTextRetrying doesn't retry it.
export class ChallengeError extends HttpError {
  constructor(url: string, status: number, action: string) {
    super(url, status);
    this.name = "ChallengeError";
    this.message = `${url} ${CHALLENGE_TEXT} (${action})`;
  }
}

// Whether a stored sync error (the snapshot keeps only its message) was a
// ChallengeError.
export function isChallengeMessage(message: string): boolean {
  return message.includes(CHALLENGE_TEXT);
}

// Fetch a URL and return its body as text, throwing on non-2xx and on a bot
// challenge so callers never parse an error page as data.
export async function fetchText(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  init: RequestInit = {},
): Promise<string> {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
    headers: mergeHeaders({ "User-Agent": USER_AGENT }, init.headers),
  });
  const challenge = response.headers.get("x-amzn-waf-action") ?? response.headers.get("cf-mitigated");
  if (challenge) throw new ChallengeError(url, response.status, challenge);
  if (!response.ok) throw new HttpError(url, response.status);
  return response.text();
}

// fetchText, tried once more when the request never answered (it hit the
// timeout or the connection dropped). An HttpError is an answer, so it isn't
// retried. For upstreams that sometimes hang: Goodreads leaves about one
// request in 40 without a response. Worst case is two timeouts in a row.
export async function fetchTextRetrying(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  init: RequestInit = {},
): Promise<string> {
  try {
    return await fetchText(fetchImpl, url, init);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return fetchText(fetchImpl, url, init);
  }
}

export async function fetchJson(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  init: RequestInit = {},
): Promise<unknown> {
  const text = await fetchText(fetchImpl, url, {
    ...init,
    headers: mergeHeaders({ Accept: "application/json" }, init.headers),
  });
  return JSON.parse(text);
}

// An upstream URL is rendered only when it is http(s): never javascript:,
// data: or a relative path. Returns the trimmed input unchanged, or "".
export function httpUrl(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  try {
    const { protocol } = new URL(trimmed);
    return protocol === "http:" || protocol === "https:" ? trimmed : "";
  } catch {
    return "";
  }
}

export function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// Convert any parseable date string to ISO 8601; empty string if unusable.
export function toIso(value: string | undefined | null): string {
  if (!value) return "";
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? "" : new Date(time).toISOString();
}
