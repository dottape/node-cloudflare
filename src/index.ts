import { env } from "cloudflare:workers";
import { declarePricing, policy } from "./pricing.ts";

const common = {
	"Cache-Control": "no-store, no-transform",
	"X-Content-Type-Options": "nosniff",
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Expose-Headers": "Accept-Ranges, Content-Range, ETag",
};
const capabilities = {
	profile: "dottape-public-replica-experimental",
	download: "/tapes/{sha256}.tape",
	ranges: "bytes",
	privateDelivery: false,
	pricing: declarePricing(policy),
};

function empty(status: number, extra: Record<string, string> = {}) {
	return new Response(null, { status, headers: { ...common, ...extra } });
}

function json(data: unknown, head: boolean) {
	return new Response(head ? null : JSON.stringify(data), {
		headers: { ...common, "Content-Type": "application/json; charset=utf-8" },
	});
}

// Support one byte range, including open ends and suffixes. Never combine ranges.
function byteRange(value: string, size: number) {
	const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
	if (!match || (!match[1] && !match[2])) return null;
	const first = Number(match[1]);
	const last = Number(match[2]);
	if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
	const offset = match[1] ? first : Math.max(0, size - last);
	const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1;
	return offset <= end ? { offset, length: end - offset + 1 } : null;
}

type Release = { sha256: string; bytes: number; etag: string };

async function download(request: Request, hash: string) {
	const marker = await env.TAPES.get(`published/${hash}.json`);
	if (!marker) return empty(404);
	if (marker.size > 1024) {
		await marker.body.cancel();
		return empty(503);
	}
	const release = await marker.json<Release>();
	if (
		release.sha256 !== hash ||
		!Number.isSafeInteger(release.bytes) ||
		release.bytes < 1 ||
		typeof release.etag !== "string" ||
		!/^[0-9a-f]{32}$/.test(release.etag)
	)
		return empty(503);

	const key = `public/${hash}.tape`;
	const meta = await env.TAPES.head(key);
	if (!meta || release.etag !== meta.etag || release.bytes !== meta.size) return empty(503);
	const etag = `"${hash}"`;
	const headers = {
		...common,
		"Content-Type": "application/octet-stream",
		"Content-Disposition": `attachment; filename="${hash}.tape"`,
		"Accept-Ranges": "bytes",
		"Content-Length": String(meta.size),
		ETag: etag,
	};
	if (
		request.headers
			.get("If-None-Match")
			?.split(",")
			.some((tag) => tag.trim() === "*" || tag.trim().replace(/^W\//, "") === etag)
	)
		return empty(304, { ETag: etag });
	if (request.method === "HEAD") return new Response(null, { headers });

	const value = request.headers.get("Range");
	const ifRange = request.headers.get("If-Range");
	let range;
	if (value !== null && (ifRange === null || ifRange === etag)) {
		range = byteRange(value, meta.size);
		if (!range) return empty(416, { "Content-Range": `bytes */${meta.size}` });
	}
	// Pin the storage version across the metadata lookup and streamed read.
	const object = await env.TAPES.get(key, { onlyIf: { etagMatches: release.etag }, range });
	if (!object || !("body" in object)) return empty(503);
	if (!range) return new Response(object.body, { headers });
	const end = range.offset + range.length - 1;
	return new Response(object.body, {
		status: 206,
		headers: {
			...headers,
			"Content-Range": `bytes ${range.offset}-${end}/${meta.size}`,
			"Content-Length": String(range.length),
		},
	});
}

export default {
	async fetch(request: Request): Promise<Response> {
		const head = request.method === "HEAD";
		if (request.method === "OPTIONS") {
			return empty(204, {
				"Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
				"Access-Control-Allow-Headers": "Range, If-Range, If-None-Match",
			});
		}
		if (request.method !== "GET" && !head) return empty(405, { Allow: "GET, HEAD, OPTIONS" });
		const path = new URL(request.url).pathname;
		if (path === "/healthz") return json({ ok: true }, head);
		if (path === "/.well-known/dottape-node.json") return json(capabilities, head);
		const match = /^\/tapes\/([0-9a-f]{64})\.tape$/.exec(path);
		if (!match) return empty(404);
		try {
			return await download(request, match[1]);
		} catch {
			return empty(503);
		}
	},
} satisfies ExportedHandler;
