import { afterEach, expect, it, vi } from "vite-plus/test";
import { countDelivery } from "../src/delivery.ts";

const archive = "1b".repeat(32);
const secret = "fb".repeat(32);
const origin = "https://tapes.unstream.app";
const url = origin + "/tapes/" + archive + ".tape";
const pins = new Map([[archive, { bytes: 4 }]]);
const headers = {
	"Content-Length": "4",
	"Content-Type": "application/octet-stream",
	ETag: '"' + archive + '"',
};
const file = () => new Response("demo", { headers });
function context() {
	const tasks: Promise<unknown>[] = [];
	return {
		tasks,
		waitUntil(task: Promise<unknown>) {
			tasks.push(task);
		},
	};
}
afterEach(() => {
	vi.unstubAllGlobals();
});

it("preserves bytes and signs one report without request data after the stream completes", async () => {
	const sink = vi.fn(
		async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }),
	);
	vi.stubGlobal("fetch", sink);
	const ctx = context();
	const request = new Request(url, { headers: { Cookie: "private", "User-Agent": "listener" } });
	const out = countDelivery(request, file(), pins, origin, secret, ctx);
	expect(sink).not.toHaveBeenCalled();
	expect(out.headers.get("Content-Length")).toBe("4");
	expect(out.headers.get("ETag")).toBe(headers.ETag);
	expect(new TextDecoder().decode(await out.arrayBuffer())).toBe("demo");
	await Promise.all(ctx.tasks);
	expect(sink).toHaveBeenCalledTimes(1);
	const [endpoint, init] = sink.mock.calls[0];
	expect(endpoint).toBe("https://api.dottape.dev/api/analytics/delivery");
	expect(init.method).toBe("POST");
	expect(init.redirect).toBe("manual");
	expect(init.headers).toEqual({ "Content-Type": "application/json" });
	expect(init.signal).toBeDefined();
	if (typeof init.body !== "string") throw new Error("Missing JSON");
	const data = JSON.parse(init.body) as Record<string, string>;
	expect(data).toEqual({
		origin,
		archive,
		time: expect.any(Number),
		nonce: expect.stringMatching(/^[0-9a-f]{64}$/),
		signature: expect.stringMatching(/^[0-9a-f]{64}$/),
	});
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["verify"],
	);
	const signature = Uint8Array.from(data.signature.match(/../g) ?? [], (byte) =>
		Number.parseInt(byte, 16),
	);
	const message = ["dottape-delivery-v1", origin, archive, data.time, data.nonce].join("\n");
	expect(await crypto.subtle.verify("HMAC", key, signature, encoder.encode(message))).toBe(true);
});

it("skips probes, HEAD, ranges, failed responses and unpinned locations", async () => {
	const sink = vi.fn();
	vi.stubGlobal("fetch", sink);
	const ctx = context();
	const response = file();
	for (const request of [
		new Request(url, { method: "HEAD" }),
		new Request(url, { headers: { range: "bytes=0-3" } }),
		new Request(url, { headers: { "X-DotTape-Probe": "1" } }),
		new Request(url.replace(archive, "c".repeat(64))),
		new Request(url.replace(origin, "https://other.example")),
		new Request(origin + "/healthz"),
	])
		expect(countDelivery(request, response, pins, origin, secret, ctx)).toBe(response);
	for (const other of [
		new Response(null, { status: 404 }),
		new Response("demo", { headers, status: 206 }),
		new Response("abc"),
	]) {
		expect(countDelivery(new Request(url), other, pins, origin, secret, ctx)).toBe(other);
	}
	expect(countDelivery(new Request(url), response, pins, origin, undefined, ctx)).toBe(response);
	expect(new TextDecoder().decode(await response.arrayBuffer())).toBe("demo");
	expect(ctx.tasks).toHaveLength(0);
	expect(sink).not.toHaveBeenCalled();
});

it("suppresses incomplete streams and leaves finished downloads intact on sink failure", async () => {
	const sink = vi.fn().mockRejectedValue(new Error("unavailable"));
	vi.stubGlobal("fetch", sink);
	const ctx = context();
	const truncated = countDelivery(
		new Request(url),
		new Response("ab", { headers }),
		pins,
		origin,
		secret,
		ctx,
	);
	await expect(truncated.arrayBuffer()).rejects.toThrow();
	await Promise.all(ctx.tasks);
	expect(sink).not.toHaveBeenCalled();
	const delivered = countDelivery(new Request(url), file(), pins, origin, secret, ctx);
	expect(new TextDecoder().decode(await delivered.arrayBuffer())).toBe("demo");
	await Promise.all(ctx.tasks);
	expect(sink).toHaveBeenCalledTimes(1);
});

it("does not submit a count when the downstream reader cancels a multi-chunk stream", async () => {
	const sink = vi.fn();
	vi.stubGlobal("fetch", sink);
	const ctx = context();
	const stream = new ReadableStream<Uint8Array>({
		pull(controller) {
			controller.enqueue(new Uint8Array([0]));
		},
	});
	const out = countDelivery(
		new Request(url),
		new Response(stream, { headers }),
		pins,
		origin,
		secret,
		ctx,
	);
	const reader = out.body!.getReader();
	await reader.read();
	await reader.cancel();
	await Promise.all(ctx.tasks);
	expect(sink).not.toHaveBeenCalled();
});
