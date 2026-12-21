import { env, exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";
import demos from "../src/demos.ts";

const dot = "https://tapes.dottape.dev";
const unstream = "https://tapes.unstream.app";
const path = "/.well-known/dottape-verification.txt";
const challenge = "f0".repeat(32);
const query = "?challenge=" + challenge;
// Public test vectors independently computed using Python hmac.digest.
const fixture = { DOMAIN_PROOF_ORIGIN: dot, DOMAIN_PROOF_KEY: "0123456789abcdef".repeat(4) };

it("signs only the canonical three-line domain proof with the literal UTF-8 key", async () => {
	for (const [origin, signature] of [
		[dot, "df95881330579ad524fb9e4013bc38fafa5b798ec994e2230cfe33aa7f170059"],
		[unstream, "9e564e15257f2eea792c29a8f786ee17d10a838f0a932652bd5f8c9c68eb582d"],
	]) {
		const bindings = { ...fixture, DOMAIN_PROOF_ORIGIN: origin };
		const res = await demos.fetch(new Request(origin + path + query), bindings);
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toContain("no-store");
		expect(res.headers.get("Content-Type")).toContain("text/plain");
		expect(res.headers.has("Access-Control-Allow-Origin")).toBe(false);
		expect(await res.text()).toBe(signature);
		const next = await demos.fetch(
			new Request(origin + path + "?challenge=" + "0".repeat(64)),
			bindings,
		);
		expect(await next.text()).not.toBe(signature);
	}
});

async function reject(res: Response) {
	expect(res.status).toBe(404);
	expect(res.headers.get("Cache-Control")).toContain("no-store");
	expect(await res.text()).toBe("");
}

it("keeps static R2 challenges separate even when a proof cannot be signed", async () => {
	await env.TAPES.put("verification/domain.txt", challenge);
	try {
		const url = dot + path;
		expect(await (await demos.fetch(new Request(url))).text()).toBe(challenge);
		expect((await demos.fetch(new Request(url, { method: "HEAD" }))).status).toBe(200);
		await reject(await exports.default.fetch(url + query));
		for (const secret of [
			undefined,
			"",
			"a".repeat(63),
			"b".repeat(65),
			"A".repeat(64),
			"z".repeat(64),
			challenge + "\n",
		]) {
			await reject(
				await demos.fetch(new Request(url + query), { ...fixture, DOMAIN_PROOF_KEY: secret }),
			);
		}
		for (const invalid of [
			"?other=x",
			"?challenge=",
			query + "&",
			query + "&other=test",
			query + "&challenge=" + challenge,
			"?challenge=" + challenge.toUpperCase(),
			query.slice(0, -1),
			query + "0",
			"?challenge=%66" + challenge.slice(1),
			query + "%0A",
			query + "#fragment",
		]) {
			await reject(await demos.fetch(new Request(url + invalid), fixture));
		}
	} finally {
		await env.TAPES.delete("verification/domain.txt");
	}
});

it("rejects foreign domains, unconfigured origins and non-GET challenges", async () => {
	for (const origin of [
		unstream,
		dot + ".example.org",
		dot + ":8080",
		"http://tapes.dottape.dev",
	]) {
		await reject(await demos.fetch(new Request(origin + path + query), fixture));
	}
	for (const origin of [undefined, "https://example.org"]) {
		await reject(
			await demos.fetch(new Request((origin ?? dot) + path + query), {
				...fixture,
				DOMAIN_PROOF_ORIGIN: origin,
			}),
		);
	}
	for (const method of ["HEAD", "OPTIONS", "POST", "PUT", "DELETE"]) {
		await reject(await demos.fetch(new Request(dot + path + query, { method }), fixture));
	}
});
