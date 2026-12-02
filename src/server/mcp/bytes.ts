/**
 * Where `upload_asset`'s bytes come from (`../../../docs/specs/platform/mcp-upload-handoff.md`
 * decisions 10 and 11): base64 in `data`, capped so a file's bytes do not pass through the
 * model, or a public `url` the Worker fetches itself.
 *
 * **`refusedUrl` is a screen, not a guarantee.** workerd has no resolver, so a hostname that
 * resolves to a private address cannot be seen from here; what it can refuse is every
 * address a name is not needed to reach (IP literals, `localhost`, single-label and
 * private-suffix names), the deployment itself, and anything but the scheme's own port.
 * The spec's Edge cases name the residual risk.
 */
import { FolioError } from "../errors";
import { MAX_UPLOAD_BYTES, readCappedBody } from "../assets";
import { INVALID_PARAMS, RpcFault } from "./rpc";
import { FOLIO_VERSION } from "../version";

/** What `upload_asset`'s `data` may decode to. Past it, the agent is pointed at `create_upload`. */
export const MAX_INLINE_BYTES = 256 * 1024;
/** `MAX_INLINE_BYTES` as base64 characters (349 528): checked on the string, before `atob`. */
export const MAX_INLINE_BASE64 = Math.ceil(MAX_INLINE_BYTES / 3) * 4;
export const URL_FETCH_TIMEOUT_MS = 15_000;
export const MAX_REDIRECTS = 3;

const OVER_INLINE =
  "data is over the 256 KB inline limit. Use create_upload to send the file from a shell, or url if it is online.";

/**
 * Base64 to bytes. `atob` is in workerd; `Buffer` is not.
 *
 * The buffer is allocated explicitly rather than by `new Uint8Array(n)` so its
 * type is `ArrayBuffer` and not `ArrayBufferLike` — the latter is not a
 * `BodyInit`, and casting to make it one would be hiding the same question.
 *
 * The string is measured before `atob` sees it, so an oversized `data` costs a length
 * read and not a decode; the decoded length is checked too, because base64 with
 * embedded whitespace can pass the first check.
 */
export function decodeInline(value: unknown): ArrayBuffer {
  if (typeof value !== "string") {
    throw new RpcFault(INVALID_PARAMS, "data must be a base64 string");
  }
  if (value.length > MAX_INLINE_BASE64) throw new RpcFault(INVALID_PARAMS, OVER_INLINE);
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    throw new RpcFault(INVALID_PARAMS, "data is not valid base64");
  }
  if (binary.length > MAX_INLINE_BYTES) throw new RpcFault(INVALID_PARAMS, OVER_INLINE);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return buffer;
}

const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

/**
 * Why `url` may not be fetched, or null when it may. `self` is the deployment's own
 * origin. Pure: the reason is a sentence that begins `url`, ready to be a message.
 */
export function refusedUrl(url: URL, self: string): string | null {
  if (url.protocol !== "http:" && url.protocol !== "https:") return "url must be http or https";
  if (url.username !== "" || url.password !== "") {
    return "url may not carry a username or password";
  }
  // `URL` drops a scheme's own port, so any port left is a non-default one.
  if (url.port !== "")
    return "url may not name a port; only the standard http and https ports are used";
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  const notPublic = `url's host '${url.hostname}' is not a public name`;
  // `URL` normalises `0x7f.1` and `2130706433` to dotted form, and brackets any IPv6.
  if (host.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return notPublic;
  if (host === "localhost" || PRIVATE_SUFFIXES.some((s) => host.endsWith(s))) return notPublic;
  if (!host.includes(".")) return notPublic;
  if (new URL(self).host.toLowerCase() === url.host.toLowerCase()) {
    return `url's host '${url.hostname}' is this deployment; reference the existing asset or use create_upload`;
  }
  return null;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

class Deadline extends Error {}

/**
 * `url`'s bytes, fetched by the Worker: no credentials, `redirect: "manual"` so every hop
 * is screened, one deadline over every hop and the body, and the library's own 20 MB cap
 * read incrementally. Failures are `FolioError`s (`bad_request` is `-32602`, the rest
 * `-32603`) worded to be acted on.
 */
export async function fetchUploadUrl(
  raw: unknown,
  opts: { self: string; fetch?: typeof fetch },
): Promise<ArrayBuffer> {
  const doFetch = opts.fetch ?? globalThis.fetch;
  if (typeof raw !== "string") throw new FolioError("bad_request", "url must be a string");
  let current: URL;
  try {
    current = new URL(raw);
  } catch {
    throw new FolioError("bad_request", "url is not a valid URL");
  }
  const first = refusedUrl(current, opts.self);
  if (first) throw new FolioError("bad_request", first);

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Deadline());
    }, URL_FETCH_TIMEOUT_MS);
  });
  // The race can lose to the deadline with the other promise still pending.
  deadline.catch(() => {});

  const work = async (): Promise<ArrayBuffer> => {
    for (let hops = 0; ; hops++) {
      let res: Response;
      try {
        res = await doFetch(current.href, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: { "user-agent": `folio/${FOLIO_VERSION} (upload_asset)` },
        });
      } catch (e) {
        if (e instanceof Deadline || controller.signal.aborted) throw new Deadline();
        throw new FolioError("unavailable", "Could not fetch url (no answer); try again later");
      }
      if (REDIRECTS.has(res.status)) {
        await res.body?.cancel();
        const location = res.headers.get("location");
        if (!location) throw new FolioError("bad_request", "url redirected without a Location");
        if (hops >= MAX_REDIRECTS) {
          throw new FolioError("bad_request", `url redirected more than ${MAX_REDIRECTS} times`);
        }
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw new FolioError(
            "bad_request",
            `url redirected to '${location}', which is refused: it is not a valid URL`,
          );
        }
        const why = refusedUrl(next, opts.self);
        if (why) {
          throw new FolioError(
            "bad_request",
            `url redirected to '${next.href}', which is refused: ${why}`,
          );
        }
        current = next;
        continue;
      }
      if (res.status >= 400 && res.status < 500) {
        await res.body?.cancel();
        throw new FolioError(
          "bad_request",
          `url answered ${res.status}. If the site blocks automated downloads, fetch the file yourself and use create_upload.`,
        );
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new FolioError("unavailable", `Could not fetch url (${res.status}); try again later`);
      }
      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
        await res.body?.cancel();
        throw new FolioError("too_large", "File is larger than 20MB");
      }
      try {
        return await readCappedBody(res.body, MAX_UPLOAD_BYTES);
      } catch (e) {
        if (e instanceof FolioError) throw e;
        if (controller.signal.aborted) throw new Deadline();
        throw new FolioError("unavailable", "Could not fetch url (no answer); try again later");
      }
    }
  };

  try {
    return await Promise.race([work(), deadline]);
  } catch (e) {
    if (e instanceof Deadline) {
      throw new FolioError("unavailable", "url did not finish within 15 seconds");
    }
    throw e;
  } finally {
    clearTimeout(timer);
    // Whatever is still running (the loser of the race) has nothing left to read.
    controller.abort();
  }
}
