import { env, exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";
import demos from "../src/demos.ts";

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
				telemetry: {
					health: "/healthz",
					ready: "/readyz",
					metrics: "/metrics",
					format: "prometheus-0.0.4",
				},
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

it("serves only the current, well-formed public verification challenge", async () => {
	const path = "/.well-known/dottape-verification.txt";
	const key = "verification/domain.txt";
	const challenge = "abcdef01".repeat(8);
	await request(path, 404);
	for (const value of [
		challenge + "\n",
		challenge.slice(1),
		challenge.toUpperCase(),
		"x".repeat(64),
		"a".repeat(8192),
	]) {
		await env.TAPES.put(key, value);
		expect(await (await request(path, 404)).text()).toBe("");
		await request(path, 404, { method: "HEAD" });
	}
	await env.TAPES.put(key, challenge);
	const res = await request(path, 200);
	expect(res.headers.get("Content-Type")).toContain("text/plain");
	expect(await res.text()).toBe(challenge);
	const head = await request(path, 200, { method: "HEAD" });
	expect(head.headers.get("Content-Length")).toBe("64");
	expect(await head.text()).toBe("");
	await request("/" + key, 404);
	await request(path, 405, { method: "PUT" });
	await env.TAPES.delete(key);
	await request(path, 404);
});

it("exposes only aggregate liveness and readiness, including with an empty bucket", async () => {
	expect(await (await request("/readyz", 200)).json()).toEqual({ ready: true });
	const res = await request("/metrics", 200);
	expect(res.headers.get("Content-Type")).toContain("text/plain; version=0.0.4");
	expect(await res.text()).toBe(
		"# TYPE dottape_node_live gauge\ndottape_node_live 1\n# TYPE dottape_node_ready gauge\ndottape_node_ready 1\n",
	);
	for (const url of ["/readyz", "/metrics"]) {
		expect(await (await request(url, 200, { method: "HEAD" })).text()).toBe("");
		await request(url, 405, { method: "POST" });
	}
});

it("limits demo deployments even if a fourth release is marked public", async () => {
	const { path } = await fixture("not a reviewed demo");
	await request(path, 200);
	for (const init of [{}, { method: "HEAD" }, { headers: { Range: "bytes=0-1" } }]) {
		const res = await demos.fetch(new Request("https://example.com" + path, init));
		expect(res.status).toBe(404);
	}
});

it("requires a release marker and rejects replacement bytes at a demo path", async () => {
	for (const hash of [
		"25b385ed5b82244731740a05253db0f1c62f40dfc8cfceaaecd5493a2cef885b",
		"9ba35f94046fbe17b1a7fd895fef21d00230425ec88ea16e215b316463c0eaf4",
		"b3e99ddd02e0ad0f36ccd891ab975b82083e20c3379d0ef3f5e09b9ccbd493b7",
	]) {
		const url = "https://example.com/tapes/" + hash + ".tape";
		const object = await env.TAPES.put("public/" + hash + ".tape", "other");
		expect((await demos.fetch(new Request(url))).status).toBe(404);
		await env.TAPES.put(
			"published/" + hash + ".json",
			JSON.stringify({ sha256: hash, bytes: 5, etag: object?.etag }),
		);
		expect((await demos.fetch(new Request(url))).status).toBe(503);
	}
});
