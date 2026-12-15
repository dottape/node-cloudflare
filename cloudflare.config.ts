import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import * as demos from "./src/demos.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => {
	const compatibilityDate = "2026-12-08";
	if (mode === "dottape-demo" || mode === "unstream-demo") {
		const hostname = mode === "dottape-demo" ? "tapes.dottape.dev" : "tapes.unstream.app";
		const bucket = mode === "dottape-demo" ? "dottape-public-demos" : "unstream-public-demos";
		return {
			worker: {
				name: mode + "-node",
				compatibilityDate,
				entrypoint: demos,
				workersDev: false,
				previewUrls: false,
				domains: [{ hostname, production: true, previews: false }],
				env: {
					TAPES: bindings.r2({ name: bucket }),
					DOMAIN_PROOF_ORIGIN: bindings.text("https://" + hostname),
					DOMAIN_PROOF_KEY: bindings.secret(),
				},
			},
		};
	}
	return {
		worker: {
			name: "dottape-node",
			compatibilityDate,
			entrypoint,
			env: {
				// Give each operator its own private bucket. Never bind a personal library.
				TAPES: bindings.r2(),
			},
		},
	};
});
