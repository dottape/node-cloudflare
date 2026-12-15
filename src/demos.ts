import { countDelivery } from "./delivery.ts";
import { createNode } from "./index.ts";

// Single-part upload validators for the three reviewed archives. Each replica
// still requires a release marker, and readers must check the complete SHA-256.
const demos = new Map([
	// Harbour Lights
	[
		"25b385ed5b82244731740a05253db0f1c62f40dfc8cfceaaecd5493a2cef885b",
		{ bytes: 34543, etag: "2ae256ae743edd2453f91a7de26894c2" },
	],
	// Harbour Lights, illustrated
	[
		"9ba35f94046fbe17b1a7fd895fef21d00230425ec88ea16e215b316463c0eaf4",
		{ bytes: 271154, etag: "660984bb8a53d2bfeba6dea32b733432" },
	],
	// On the way home
	[
		"b3e99ddd02e0ad0f36ccd891ab975b82083e20c3379d0ef3f5e09b9ccbd493b7",
		{ bytes: 2791155, etag: "99df81ef5fe8946c96a234b6dc51b3d2" },
	],
]);

const replica = createNode(demos);
const proofPath = "/.well-known/dottape-verification.txt";
const hex = /^[0-9a-f]{64}$/;
const utf8 = new TextEncoder();
const proofHeaders = {
	"Cache-Control": "no-store, no-transform",
	"Content-Type": "text/plain; charset=utf-8",
	"X-Content-Type-Options": "nosniff",
};

interface ProofBindings {
	DOMAIN_PROOF_ORIGIN?: string;
	DOMAIN_PROOF_KEY?: string;
}

export default {
	async fetch(
		request: Request,
		bindings: ProofBindings = {},
		ctx?: Pick<ExecutionContext, "waitUntil">,
	): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname !== proofPath || !request.url.includes("?")) {
			const response = await replica.fetch(request);
			return countDelivery(
				request,
				response,
				demos,
				bindings.DOMAIN_PROOF_ORIGIN,
				bindings.DOMAIN_PROOF_KEY,
				ctx,
			);
		}

		const { DOMAIN_PROOF_ORIGIN: origin, DOMAIN_PROOF_KEY: secret } = bindings;
		const challenge = url.searchParams.get("challenge");
		if (
			request.method !== "GET" ||
			(origin !== "https://tapes.dottape.dev" && origin !== "https://tapes.unstream.app") ||
			typeof secret !== "string" ||
			!hex.test(secret) ||
			!challenge ||
			!hex.test(challenge) ||
			request.url !== origin + proofPath + "?challenge=" + challenge
		) {
			return new Response(null, { status: 404, headers: proofHeaders });
		}

		const key = await crypto.subtle.importKey(
			"raw",
			utf8.encode(secret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
		const message = utf8.encode(`dottape-node-proof-v1\n${origin}\n${challenge}`);
		const signature = await crypto.subtle.sign("HMAC", key, message);
		const body = Array.from(new Uint8Array(signature), (byte) =>
			byte.toString(16).padStart(2, "0"),
		).join("");
		return new Response(body, { headers: proofHeaders });
	},
};
