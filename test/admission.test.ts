import { env, exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";
import { archive, release } from "../scripts/admission-fixture.ts";
import { declarePricing, policy } from "../src/pricing.ts";

const origin = "https://replica.music-lab.dev";
const proof = "bc".repeat(32);

async function seed() {
	await env.TAPES.put("verification/domain.txt", proof);
	await env.TAPES.put(`public/${release.sha256}.tape`, archive);
	await env.TAPES.put(`published/${release.sha256}.json`, JSON.stringify(release));
}

it("serves the registry admission checks from the default private R2 binding", async () => {
	await seed();
	const get = (path: string, headers = {}) =>
		exports.default.fetch(origin + path, { headers, redirect: "manual" });
	const verify = "/.well-known/dottape-verification.txt";
	expect(await (await get(verify)).text()).toBe(proof);
	expect(await (await get("/.well-known/dottape-node.json")).json()).toEqual({
		profile: "dottape-public-replica-experimental",
		download: "/tapes/{sha256}.tape",
		ranges: "bytes",
		privateDelivery: false,
		telemetry: {
			health: "/healthz",
			ready: "/readyz",
			metrics: "/metrics",
			format: "prometheus-0.0.4",
		},
		pricing: declarePricing(policy),
	});
	expect(await (await get("/healthz")).json()).toEqual({ ok: true });
	expect(await (await get("/readyz")).json()).toEqual({ ready: true });
	const metrics = await (await get("/metrics")).text();
	expect(metrics).toMatch(/^dottape_node_ready 1$/m);
	expect(metrics).toMatch(/^dottape_node_live 1$/m);
	const path = `/tapes/${release.sha256}.tape`;
	const probe = { "X-DotTape-Probe": "1" };
	const full = await get(path, probe);
	expect(full.status).toBe(200);
	const hash = await crypto.subtle.digest("SHA-256", await full.arrayBuffer());
	expect(
		Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join(""),
	).toBe(release.sha256);
	const range = await get(path, { ...probe, Range: "bytes=395-" });
	expect(range.status).toBe(206);
	expect(range.headers.get("Content-Range")).toBe("bytes 395-426/427");
	expect(new Uint8Array(await range.arrayBuffer())).toEqual(archive.slice(-32));
	await env.TAPES.delete(["verification/domain.txt", `published/${release.sha256}.json`]);
	expect((await get(verify)).status).toBe(404);
	expect((await get(path)).status).toBe(404);
});
