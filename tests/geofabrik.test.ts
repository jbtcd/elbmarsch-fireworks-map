import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildGeofabrikUserAgent,
  computeRetryDelayMs,
  ensureSingleExtract,
  extractNetworkErrorCode,
  fetchWithRetry,
  isRetryableHttpStatus,
  isRetryableNetworkError,
  parseRetryAfterMs,
} from "../scripts/lib/geofabrik";
import type { GeofabrikExtractConfig } from "../src/config/data-source.config";

const TEST_EXTRACT: GeofabrikExtractConfig = {
  id: "test-region",
  name: "Test Region",
  role: "primary",
  filename: "test-region-latest.osm.pbf",
  url: "https://download.geofabrik.de/europe/germany/test-region-latest.osm.pbf",
  md5Url:
    "https://download.geofabrik.de/europe/germany/test-region-latest.osm.pbf.md5",
};

describe("geofabrik retry, backoff & User-Agent helpers", () => {
  test("buildGeofabrikUserAgent respects GEOFABRIK_USER_AGENT, GITHUB_REPOSITORY, and repoUrl fallback", () => {
    expect(
      buildGeofabrikUserAgent({
        GEOFABRIK_USER_AGENT: "custom-agent/2.0 (+https://example.org)",
        GITHUB_REPOSITORY: "owner/repo",
      }),
    ).toBe("custom-agent/2.0 (+https://example.org)");

    expect(
      buildGeofabrikUserAgent({
        GITHUB_REPOSITORY: "jbtcd/elbmarsch-fireworks-map",
      }),
    ).toBe(
      "elbmarsch-fireworks-map/1.0 (+https://github.com/jbtcd/elbmarsch-fireworks-map)",
    );

    expect(buildGeofabrikUserAgent({})).toContain(
      "elbmarsch-fireworks-map/1.0 (+https://github.com/",
    );
  });

  test("parseRetryAfterMs handles delta-seconds, HTTP-date, and invalid values", () => {
    expect(parseRetryAfterMs("30", 1_000)).toBe(30_000);
    expect(parseRetryAfterMs("0", 1_000)).toBe(0);

    const nowMs = Date.parse("2026-12-25T04:00:00Z");
    expect(parseRetryAfterMs("Fri, 25 Dec 2026 04:00:45 GMT", nowMs)).toBe(
      45_000,
    );
    expect(parseRetryAfterMs("Fri, 25 Dec 2026 03:59:00 GMT", nowMs)).toBe(0);
    expect(parseRetryAfterMs("not-a-date", nowMs)).toBeNull();
    expect(parseRetryAfterMs(null, nowMs)).toBeNull();
  });

  test("classifies transient HTTP statuses and network error codes cleanly", () => {
    for (const status of [408, 429, 500, 502, 503, 504]) {
      expect(isRetryableHttpStatus(status)).toBe(true);
    }
    for (const status of [200, 304, 400, 401, 403, 404, 410]) {
      expect(isRetryableHttpStatus(status)).toBe(false);
    }

    const connRefused = Object.assign(
      new TypeError("ECONNREFUSED: Unable to connect."),
      { code: "ECONNREFUSED" },
    );
    expect(extractNetworkErrorCode(connRefused)).toBe("ECONNREFUSED");
    expect(isRetryableNetworkError(connRefused)).toBe(true);

    const nestedUndici = new Error("fetch failed", {
      cause: { code: "UND_ERR_CONNECT_TIMEOUT" },
    });
    expect(extractNetworkErrorCode(nestedUndici)).toBe(
      "UND_ERR_CONNECT_TIMEOUT",
    );
    expect(isRetryableNetworkError(nestedUndici)).toBe(true);
  });

  test("fetchWithRetry sends explicit User-Agent header on every request", async () => {
    const seenUserAgents: (string | null)[] = [];
    const response = await fetchWithRetry(
      TEST_EXTRACT.url,
      {},
      {
        userAgent: "elbmarsch-fireworks-map/1.0 (+https://github.com/test/repo)",
        fetchImpl: async (_url, init) => {
          seenUserAgents.push(new Headers(init?.headers).get("User-Agent"));
          return new Response("ok", { status: 200 });
        },
        sleepImpl: async () => undefined,
      },
    );

    expect(response.status).toBe(200);
    expect(seenUserAgents).toEqual([
      "elbmarsch-fireworks-map/1.0 (+https://github.com/test/repo)",
    ]);
  });

  test("fetchWithRetry retries transient ECONNREFUSED TypeError with exponential backoff and succeeds", async () => {
    let attempts = 0;
    const sleeps: number[] = [];

    const response = await fetchWithRetry(
      TEST_EXTRACT.url,
      {},
      {
        label: "niedersachsen",
        maxAttempts: 5,
        initialDelayMs: 10_000,
        maxDelayMs: 120_000,
        jitterRatio: 0.1,
        randomImpl: () => 0.5,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
        fetchImpl: async () => {
          attempts += 1;
          if (attempts <= 2) {
            throw Object.assign(
              new TypeError("ECONNREFUSED: Unable to connect."),
              { code: "ECONNREFUSED" },
            );
          }
          return new Response("pbf-payload", { status: 200 });
        },
      },
    );

    expect(attempts).toBe(3);
    expect(await response.text()).toBe("pbf-payload");
    // Attempt 1 -> 10_000 + 5% = 10_500; Attempt 2 -> 20_000 + 5% = 21_000
    expect(sleeps).toEqual([10_500, 21_000]);
  });

  test("fetchWithRetry retries HTTP 429 & 503 and honors Retry-After clamped to maxDelayMs", async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const nowMs = Date.parse("2026-12-25T04:00:00Z");

    const response = await fetchWithRetry(
      TEST_EXTRACT.url,
      {},
      {
        label: "hamburg",
        maxAttempts: 5,
        initialDelayMs: 10_000,
        maxDelayMs: 60_000,
        jitterRatio: 0,
        nowImpl: () => nowMs,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
        fetchImpl: async () => {
          attempts += 1;
          if (attempts === 1) {
            return new Response("rate limited", {
              status: 429,
              headers: { "Retry-After": "25" },
            });
          }
          if (attempts === 2) {
            return new Response("service unavailable", {
              status: 503,
              headers: { "Retry-After": "999" }, // Clamped to maxDelayMs (60_000)
            });
          }
          return new Response("ok", { status: 200 });
        },
      },
    );

    expect(attempts).toBe(3);
    expect(response.status).toBe(200);
    expect(sleeps).toEqual([25_000, 60_000]);
  });

  test("fetchWithRetry fails immediately without retrying on HTTP 404", async () => {
    let attempts = 0;
    const sleeps: number[] = [];

    await expect(
      fetchWithRetry(
        TEST_EXTRACT.url,
        {},
        {
          maxAttempts: 5,
          sleepImpl: async (ms) => {
            sleeps.push(ms);
          },
          fetchImpl: async () => {
            attempts += 1;
            return new Response("Not Found", {
              status: 404,
              statusText: "Not Found",
            });
          },
        },
      ),
    ).rejects.toThrow(/HTTP 404/);

    expect(attempts).toBe(1);
    expect(sleeps).toEqual([]);
  });

  test("fetchWithRetry exhausts maxAttempts cleanly and throws contextual error", async () => {
    let attempts = 0;
    const sleeps: number[] = [];

    await expect(
      fetchWithRetry(
        TEST_EXTRACT.url,
        {},
        {
          label: "sh",
          maxAttempts: 3,
          initialDelayMs: 1_000,
          maxDelayMs: 10_000,
          jitterRatio: 0,
          sleepImpl: async (ms) => {
            sleeps.push(ms);
          },
          fetchImpl: async () => {
            attempts += 1;
            throw Object.assign(new TypeError("connect ECONNREFUSED"), {
              code: "ECONNREFUSED",
            });
          },
        },
      ),
    ).rejects.toThrow(/after 3 attempt\(s\).*ECONNREFUSED/);

    expect(attempts).toBe(3);
    expect(sleeps).toEqual([1_000, 2_000]);
  });

  test("computeRetryDelayMs caps exponential backoff at maxDelayMs", () => {
    expect(
      computeRetryDelayMs({
        attempt: 6,
        initialDelayMs: 10_000,
        maxDelayMs: 120_000,
        jitterRatio: 0.2,
        retryAfterMs: null,
        randomImpl: () => 1,
      }),
    ).toBe(120_000);
  });
});

describe("ensureSingleExtract offline & streaming resilience", () => {
  test("--offline accepts a raw sidecar-less .osm.pbf (as downloaded by curl in CI) and rejects empty files", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "geofabrik-test-"));
    try {
      const pbfPath = path.join(tmpDir, TEST_EXTRACT.filename);
      await writeFile(pbfPath, Buffer.from("fake-nonempty-pbf-bytes"));

      const resolved = await ensureSingleExtract(TEST_EXTRACT, {
        cacheDir: tmpDir,
        offline: true,
        forceDownload: false,
        readTimestampImpl: async () => "2026-12-23T21:21:27Z",
      });

      expect(resolved.filePath).toBe(pbfPath);
      expect(resolved.fileSizeBytes).toBeGreaterThan(0);
      expect(resolved.osmTimestamp).toBe("2026-12-23T21:21:27Z");
      expect(resolved.md5).toBeNull();
      expect(resolved.downloaded).toBe(false);

      // Empty 0-byte file must be rejected in offline mode
      await writeFile(pbfPath, Buffer.alloc(0));
      await expect(
        ensureSingleExtract(TEST_EXTRACT, {
          cacheDir: tmpDir,
          offline: true,
          forceDownload: false,
          readTimestampImpl: async () => null,
        }),
      ).rejects.toThrow(/missing or empty/);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("ensureSingleExtract retries mid-stream failure, cleans tmp file, and saves verified extract", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "geofabrik-stream-"));
    try {
      const validPayload = Buffer.from("verified-geofabrik-pbf-content");
      const validMd5 = createHash("md5").update(validPayload).digest("hex");
      let pbfAttempts = 0;

      const resolved = await ensureSingleExtract(TEST_EXTRACT, {
        cacheDir: tmpDir,
        offline: false,
        forceDownload: true,
        readTimestampImpl: async () => "2026-12-25T00:00:00Z",
        retry: {
          maxAttempts: 3,
          initialDelayMs: 10,
          maxDelayMs: 50,
          jitterRatio: 0,
          sleepImpl: async () => undefined,
          fetchImpl: async (url) => {
            if (url.endsWith(".md5")) {
              return new Response(`${validMd5}  ${TEST_EXTRACT.filename}\n`, {
                status: 200,
              });
            }
            pbfAttempts += 1;
            if (pbfAttempts === 1) {
              // Simulate mid-stream TCP reset after HTTP 200
              const brokenStream = new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.enqueue(new Uint8Array([1, 2, 3]));
                  controller.error(
                    Object.assign(new Error("socket hang up"), {
                      code: "ECONNRESET",
                    }),
                  );
                },
              });
              return new Response(brokenStream, { status: 200 });
            }
            return new Response(validPayload, { status: 200 });
          },
        },
      });

      expect(pbfAttempts).toBe(2);
      expect(resolved.downloaded).toBe(true);
      expect(resolved.md5).toBe(validMd5);
      const saved = await readFile(resolved.filePath);
      expect(saved.equals(validPayload)).toBe(true);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
