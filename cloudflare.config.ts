import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "dottape-node",
		compatibilityDate: "2026-12-08",
		entrypoint,
		env: {
			// Give each operator its own private bucket. Never bind a personal library.
			TAPES: bindings.r2(),
		},
	},
});
