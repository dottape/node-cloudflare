import { env, exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";

async function request(path: string, status: number, init?: RequestInit) {
	const res = await exports.default.fetch("https://example.com" + path, init);
	expect(res.status).toBe(status);
	expect(res.headers.get("Cache-Control")).toContain("no-store");
	return res;
}

async function fixture(label: string, publish = true) {
	const body = new TextEncoder().encode("Side A · " + label);
	const hash = await crypto.subtle.digest("SHA-256", body);
	const sha256 = Array.from(new Uint8Array(hash), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	const key = "public/" + sha256 + ".tape";
	const marker = "published/" + sha256 + ".json";
	const stored = await env.TAPES.put(key, body);
	if (!stored) throw new Error("Cannot seed R2");
	const { etag } = stored;
	const release = { sha256, bytes: body.length, etag };
	if (publish) await env.TAPES.put(marker, JSON.stringify(release));
	return { body, key, marker, release, path: "/tapes/" + sha256 + ".tape" };
}

it("reports health and capabilities without inventory or automatic registration", async () => {
	const { release } = await fixture("discovery");
	for (const url of ["/healthz", "/.well-known/dottape-node.json"]) {
		const res = await request(url, 200);
		expect(res.headers.get("Content-Type")).toContain("application/json");
		const data = await res.json();
		if (url === "/healthz") expect(data).toEqual({ ok: true });
		else
			expect(data).toMatchObject({
				privateDelivery: false,
				ranges: "bytes",
				download: "/tapes/{sha256}.tape",
			});
		expect(JSON.stringify(data)).not.toContain(release.sha256);
		expect(data).not.toMatchObject({ registered: true });
	}
});

it("keeps unlisted data private and rejects write methods", async () => {
	const { path, key, marker, release } = await fixture("unlisted", false);
	await env.TAPES.put("private/" + release.sha256 + ".tape", "private");
	for (const url of [
		path,
		"/" + key,
		"/" + marker,
		"/private/" + release.sha256 + ".tape",
		"/tapes/",
		"/tapes/bad.tape",
	]) {
		await request(url, 404);
	}
	await request(path, 404, { method: "HEAD" });
	for (const method of ["POST", "PUT", "DELETE"]) await request(path, 405, { method });
	expect(await env.TAPES.head(key)).not.toBeNull();
});

it("withholds a malformed release, mismatched digest, wrong length or replaced object", async () => {
	const { path, marker, key, release } = await fixture("changed", false);
	for (const value of [
		"{",
		JSON.stringify({ ...release, sha256: "0".repeat(64) }),
		JSON.stringify({ ...release, bytes: 1 }),
	]) {
		await env.TAPES.put(marker, value);
		await request(path, 503);
	}
	await env.TAPES.put(marker, JSON.stringify(release));
	await env.TAPES.put(key, new Uint8Array(release.bytes));
	await request(path, 503);
});

it("serves exact bytes and consistent HEAD metadata until withdrawal", async () => {
	const { path, body, marker } = await fixture("download");
	const res = await request(path, 200);
	expect(new Uint8Array(await res.arrayBuffer())).toEqual(body);
	const head = await request(path, 200, { method: "HEAD" });
	expect(await head.text()).toBe("");
	expect(head.headers.get("Content-Length")).toBe(String(body.length));
	expect(head.headers.get("Accept-Ranges")).toBe("bytes");
	const etag = res.headers.get("ETag");
	if (!etag) throw new Error("Missing ETag");
	expect(head.headers.get("ETag")).toBe(etag);
	await request(path, 304, { headers: { "If-None-Match": etag } });
	await env.TAPES.delete(marker);
	await request(path, 404, { headers: { "If-None-Match": etag } });
});

it("resumes a single byte range and restarts for a stale If-Range validator", async () => {
	const { path, body } = await fixture("resume");
	const size = body.length;
	for (const [range, start, end] of [
		["2-5", 2, 5],
		["7-", 7, size - 1],
		["-3", size - 3, size - 1],
		["6-999", 6, size - 1],
	] as const) {
		const res = await request(path, 206, { headers: { Range: "bytes=" + range } });
		expect(res.headers.get("Content-Range")).toBe(`bytes ${start}-${end}/${size}`);
		expect(res.headers.get("Content-Length")).toBe(String(end - start + 1));
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(body.slice(start, end + 1));
	}
	const full = await request(path, 200, { headers: { Range: "bytes=3-", "If-Range": '"stale"' } });
	expect(new Uint8Array(await full.arrayBuffer())).toEqual(body);
});

it("rejects malformed, unsatisfiable and multipart ranges", async () => {
	const { path, body } = await fixture("invalid-ranges");
	for (const range of ["-", "-0", "bad", "3-1", "0-1,4-5", body.length + "-"]) {
		const res = await request(path, 416, { headers: { Range: "bytes=" + range } });
		expect(res.headers.get("Content-Range")).toBe("bytes */" + body.length);
	}
});

it("allows cross-origin range reads without credentials or write access", async () => {
	const { path } = await fixture("cors");
	const headers = {
		Origin: "https://player.example",
		"Access-Control-Request-Method": "GET",
		"Access-Control-Request-Headers": "Range, If-Range",
	};
	const res = await request(path, 204, { method: "OPTIONS", headers });
	expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
	expect(res.headers.has("Access-Control-Allow-Credentials")).toBe(false);
	expect(res.headers.get("Access-Control-Allow-Methods")).toBe("GET, HEAD, OPTIONS");
	expect(res.headers.get("Access-Control-Allow-Headers")).toContain("If-Range");
});
