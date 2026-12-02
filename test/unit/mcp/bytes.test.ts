import { afterEach, describe, expect, it, vi } from "vitest";
import type { FolioError } from "../../../src/server/errors";
import {
  decodeInline,
  fetchUploadUrl,
  MAX_INLINE_BASE64,
  MAX_INLINE_BYTES,
  refusedUrl,
  registrableDomain,
  URL_FETCH_TIMEOUT_MS,
} from "../../../src/server/mcp/bytes";
import { INVALID_PARAMS, RpcFault } from "../../../src/server/mcp/rpc";

/**
 * `upload_asset`'s two byte sources (`docs/specs/platform/mcp-upload-handoff.md`
 * decisions 10 and 11), over a stub `fetch` that records what was requested.
 */

const SELF = "https://cms.example";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("decodeInline", () => {
  const b64 = (n: number) => btoa("a".repeat(n));

  it("is 349 528 characters for 262 144 bytes", () => {
    expect(MAX_INLINE_BYTES).toBe(262_144);
    expect(MAX_INLINE_BASE64).toBe(349_528);
  });

  it("decodes exactly 262 144 bytes", () => {
    expect(decodeInline(b64(MAX_INLINE_BYTES)).byteLength).toBe(MAX_INLINE_BYTES);
  });

  it("refuses 262 145 bytes, -32602, naming create_upload", () => {
    const err = (() => {
      try {
        decodeInline(b64(MAX_INLINE_BYTES + 1));
      } catch (e) {
        return e as RpcFault;
      }
    })();
    expect(err).toBeInstanceOf(RpcFault);
    expect(err?.code).toBe(INVALID_PARAMS);
    expect(err?.message).toMatch(/create_upload/);
    expect(err?.message).toMatch(/url/);
  });

  it("refuses a 349 529-character string without calling atob", () => {
    const spy = vi.spyOn(globalThis, "atob");
    expect(() => decodeInline("A".repeat(MAX_INLINE_BASE64 + 1))).toThrow(/create_upload/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("checks the decoded length too: 262 146 bytes is exactly 349 528 characters, under the string cap", () => {
    const over = btoa("a".repeat(MAX_INLINE_BYTES + 2));
    expect(over.length).toBe(MAX_INLINE_BASE64);
    expect(() => decodeInline(over)).toThrow(/create_upload/);
  });

  it("keeps today's two messages", () => {
    expect(() => decodeInline(5)).toThrow("data must be a base64 string");
    expect(() => decodeInline("!!!")).toThrow("data is not valid base64");
  });
});

describe("refusedUrl", () => {
  const refused = (u: string) => refusedUrl(new URL(u), SELF);

  it("accepts a public https name, and :443 normalised away", () => {
    expect(refused("https://images.example/a.png")).toBeNull();
    expect(refused("http://images.example/a.png")).toBeNull();
    expect(refused("https://images.example:443/a.png")).toBeNull();
  });

  it.each([
    ["ftp://images.example/a.png", /http or https/],
    ["file:///etc/passwd", /http or https/],
    ["https://user:pw@images.example/a.png", /username or password/],
    ["https://user@images.example/a.png", /username or password/],
    ["https://images.example:8443/a.png", /port/],
    ["http://images.example:80/a.png", null],
    ["https://127.0.0.1/a.png", /not a public name/],
    ["https://[::1]/a.png", /not a public name/],
    ["https://0x7f.1/a.png", /not a public name/],
    ["https://2130706433/a.png", /not a public name/],
    ["https://169.254.169.254/latest", /not a public name/],
    ["https://localhost/a.png", /not a public name/],
    ["https://localhost./a.png", /not a public name/],
    ["https://a.localhost/a.png", /not a public name/],
    ["https://x.local/a.png", /not a public name/],
    ["https://svc.internal/a.png", /not a public name/],
    ["https://printer.home.arpa/a.png", /not a public name/],
    ["https://intranet/a.png", /not a public name/],
    ["https://cms.example/asset/x", /this deployment/],
    ["https://cms.example./asset/x", /this deployment/],
    ["https://CMS.Example/asset/x", /this deployment/],
    ["https://other.cms.example/x", /shares its domain/],
  ])("%s", (u, expected) => {
    const reason = refused(u);
    if (expected === null) expect(reason).toBeNull();
    else expect(reason).toMatch(expected);
  });
});

describe("refusedUrl against every own origin", () => {
  const own = ["https://cms.example", "https://alpha.example", "https://preview.beta.co.uk"];
  const refused = (u: string) => refusedUrl(new URL(u), own);

  it.each([
    ["https://alpha.example/x", true],
    ["https://assets.alpha.example/x", true],
    ["https://preview.beta.co.uk/x", true],
    ["https://www.beta.co.uk/x", true],
    ["https://beta.co.uk./x", true],
    ["https://other.co.uk/x", false],
    ["https://images.example/x", false],
    ["https://cms.example.evil.test/x", false],
  ])("%s", (u, isRefused) => {
    expect(refused(u) !== null).toBe(isRefused);
  });

  it("treats a tenant suffix as the registry it is, and fails closed on one it does not know", () => {
    expect(registrableDomain("a.b.example.com")).toBe("example.com");
    expect(registrableDomain("site.acct.workers.dev")).toBe("acct.workers.dev");
    expect(registrableDomain("www.example.co.uk")).toBe("example.co.uk");
    // `com.au` is not on the list: the domain is `com.au`, which refuses more, not less.
    expect(registrableDomain("www.example.com.au")).toBe("example.com.au");
    expect(registrableDomain("EXAMPLE.com.")).toBe("example.com");
  });
});

/** A stub fetch answering from a script of responses and recording each request. */
function stub(...answers: (Response | (() => Promise<Response>))[]) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    seen.push({ url: String(input), init: init ?? {} });
    const next = answers.shift();
    if (!next) throw new Error("no more answers");
    const res = typeof next === "function" ? await next() : next;
    // What a real `fetch` does with `redirect: "follow"`, so a screen that was switched off
    // shows up as a second request rather than passing unseen.
    const location = res.headers.get("location");
    if (init?.redirect === "follow" && location) return fn(new URL(location, String(input)), init);
    return res;
  });
  return { fn: fn as unknown as typeof fetch, seen };
}

const png = () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });
const redirect = (to: string, status = 302) =>
  new Response(null, { status, headers: { location: to } });
const fault = async (p: Promise<unknown>): Promise<FolioError> => {
  try {
    await p;
  } catch (e) {
    return e as FolioError;
  }
  throw new Error("expected a refusal");
};

describe("fetchUploadUrl", () => {
  it("fetches, with redirect manual, no credentials and the folio user agent", async () => {
    const { fn, seen } = stub(redirect("https://cdn.example/b.png"), png());
    const bytes = await fetchUploadUrl("https://images.example/a.png", { self: SELF, fetch: fn });
    expect(bytes.byteLength).toBe(3);
    expect(seen.map((s) => s.url)).toEqual([
      "https://images.example/a.png",
      "https://cdn.example/b.png",
    ]);
    for (const { init } of seen) {
      expect(init.redirect).toBe("manual");
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toBeNull();
      expect(headers.get("cookie")).toBeNull();
      expect(headers.get("user-agent")).toMatch(/^folio\/\S+ \(upload_asset\)$/);
    }
  });

  it("refuses a 302 to http://127.0.0.1/ after one request, naming the location", async () => {
    const { fn, seen } = stub(redirect("http://127.0.0.1/x"), png());
    const err = await fault(
      fetchUploadUrl("https://images.example/a.png", { self: SELF, fetch: fn }),
    );
    expect(err.code).toBe("bad_request");
    expect(err.message).toMatch(/redirected to 'http:\/\/127\.0\.0\.1\/x', which is refused/);
    expect(seen).toHaveLength(1);
  });

  it("follows three redirects and refuses a fourth", async () => {
    const hop = (n: number) => redirect(`https://h${n}.example/`);
    const ok = stub(hop(1), hop(2), hop(3), png());
    await expect(
      fetchUploadUrl("https://images.example/", { self: SELF, fetch: ok.fn }),
    ).resolves.toBeInstanceOf(ArrayBuffer);
    const four = stub(hop(1), hop(2), hop(3), hop(4), png());
    const err = await fault(
      fetchUploadUrl("https://images.example/", { self: SELF, fetch: four.fn }),
    );
    expect(err.message).toBe("url redirected more than 3 times");
    expect(four.seen).toHaveLength(4);
  });

  it("refuses a redirect with no Location", async () => {
    const { fn } = stub(new Response(null, { status: 302 }));
    const err = await fault(fetchUploadUrl("https://images.example/", { self: SELF, fetch: fn }));
    expect(err.code).toBe("bad_request");
  });

  it("refuses a declared 30 MB before the body is read", async () => {
    const body = new ReadableStream({
      pull() {
        throw new Error("the body was read");
      },
    });
    const { fn } = stub(
      new Response(body, { status: 200, headers: { "content-length": String(30 * 1024 * 1024) } }),
    );
    const err = await fault(fetchUploadUrl("https://images.example/", { self: SELF, fetch: fn }));
    expect(err.code).toBe("too_large");
  });

  it("refuses a streamed 21 MB", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 21) controller.enqueue(chunk);
        else controller.close();
      },
    });
    const { fn } = stub(new Response(body, { status: 200 }));
    const err = await fault(fetchUploadUrl("https://images.example/", { self: SELF, fetch: fn }));
    expect(err.code).toBe("too_large");
  });

  it("maps 404 to bad_request and 503 or a network failure to unavailable", async () => {
    const missing = await fault(
      fetchUploadUrl("https://images.example/", {
        self: SELF,
        fetch: stub(new Response("no", { status: 404 })).fn,
      }),
    );
    expect(missing.code).toBe("bad_request");
    expect(missing.message).toMatch(/answered 404.*create_upload/);
    const down = await fault(
      fetchUploadUrl("https://images.example/", {
        self: SELF,
        fetch: stub(new Response("no", { status: 503 })).fn,
      }),
    );
    expect(down.code).toBe("unavailable");
    const net = await fault(
      fetchUploadUrl("https://images.example/", {
        self: SELF,
        fetch: stub(() => Promise.reject(new TypeError("network"))).fn,
      }),
    );
    expect(net.code).toBe("unavailable");
  });

  it("is unavailable after the timeout when the host never answers", async () => {
    vi.useFakeTimers();
    const { fn } = stub(() => new Promise<Response>(() => {}));
    const pending = fault(fetchUploadUrl("https://images.example/", { self: SELF, fetch: fn }));
    await vi.advanceTimersByTimeAsync(URL_FETCH_TIMEOUT_MS + 1);
    const err = await pending;
    expect(err.code).toBe("unavailable");
    expect(err.message).toBe("url did not finish within 15 seconds");
  });

  it("refuses the first url before any request", async () => {
    const { fn, seen } = stub(png());
    const err = await fault(fetchUploadUrl("https://localhost/a.png", { self: SELF, fetch: fn }));
    expect(err.code).toBe("bad_request");
    expect(seen).toHaveLength(0);
    expect((await fault(fetchUploadUrl("not a url", { self: SELF, fetch: fn }))).code).toBe(
      "bad_request",
    );
  });
});
