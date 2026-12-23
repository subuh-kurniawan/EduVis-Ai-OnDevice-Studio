import http from "node:http";
import https from "node:https";

/**
 * Tolerant HTTP/1.1 fetch implementation for local inference servers (such as LiteRT-LM)
 * that may emit LF-only (`\n`) status/header line endings instead of strict CRLF (`\r\n`).
 * Node's default `undici` fetch rejects LF-only lines with
 * `Response does not match the HTTP/1.1 protocol (Missing expected CR after response line)`.
 */
async function toRequestBuffer(body: BodyInit | null | undefined): Promise<Buffer | undefined> {
  if (body == null) return undefined;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(new Uint8Array(body));
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  const arrayBuffer = await new Response(body).arrayBuffer();
  return Buffer.from(arrayBuffer);
}

export const tolerantLocalFetch: typeof fetch = async (input, init) => {
  const reqUrl =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  const url = new URL(reqUrl);
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);

  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => {
      headers.set(key, value);
    });
  }

  const rawHeaders: Record<string, string> = {};
  headers.forEach((value, key) => {
    rawHeaders[key] = value;
  });

  const rawBody =
    init?.body !== undefined
      ? await toRequestBuffer(init.body)
      : input instanceof Request && input.body
        ? Buffer.from(await input.arrayBuffer())
        : undefined;

  if (rawBody !== undefined && !headers.has("content-length")) {
    rawHeaders["content-length"] = String(rawBody.byteLength);
  }

  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  }

  const transport = url.protocol === "https:" ? https : http;

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    const req = transport.request(
      url,
      {
        method,
        headers: rawHeaders,
        insecureHTTPParser: true,
      },
      (res) => {
        if (settled) return;
        settled = true;

        const resHeaders = new Headers();
        for (const [key, val] of Object.entries(res.headers)) {
          if (val === undefined) continue;
          if (Array.isArray(val)) {
            for (const item of val) resHeaders.append(key, item);
          } else {
            resHeaders.set(key, val);
          }
        }

        const status = res.statusCode ?? 200;
        const statusText = res.statusMessage ?? "";
        const isNullBody = status === 204 || status === 205 || status === 304;

        if (isNullBody) {
          res.resume();
          resolve(new Response(null, { status, statusText, headers: resHeaders }));
          return;
        }

        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const onAbort = () => {
              res.destroy();
              controller.error(
                signal?.reason ?? new DOMException("The operation was aborted.", "AbortError"),
              );
            };
            signal?.addEventListener("abort", onAbort, { once: true });

            res.on("data", (chunk: Buffer) => {
              controller.enqueue(new Uint8Array(chunk));
            });
            res.on("end", () => {
              signal?.removeEventListener("abort", onAbort);
              controller.close();
            });
            res.on("error", (err) => {
              signal?.removeEventListener("abort", onAbort);
              controller.error(err);
            });
          },
          cancel() {
            res.destroy();
          },
        });

        resolve(new Response(stream, { status, statusText, headers: resHeaders }));
      },
    );

    const onAbortBeforeResponse = () => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(signal?.reason ?? new DOMException("The operation was aborted.", "AbortError"));
    };

    signal?.addEventListener("abort", onAbortBeforeResponse, { once: true });

    req.on("error", (err) => {
      signal?.removeEventListener("abort", onAbortBeforeResponse);
      if (settled) return;
      settled = true;
      reject(err);
    });

    if (rawBody !== undefined) {
      req.write(rawBody);
    }
    req.end();
  });
};
