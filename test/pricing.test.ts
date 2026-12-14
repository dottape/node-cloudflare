import { exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";
import { declarePricing, policy } from "../src/pricing.ts";

it("publishes the operator's versioned fee separately from download permissions", async () => {
	const response = await exports.default.fetch("https://example.com/.well-known/dottape-node.json");
	expect(await response.json()).toMatchObject({ pricing: declarePricing(policy) });
	for (const pricing of [
		declarePricing({ revision: 1, model: "free" }),
		declarePricing({ revision: 2, model: "fixed", currency: "EUR", amountMinor: 200 }),
		declarePricing({ revision: 3, model: "percentage", basisPoints: 500 }),
	]) {
		expect(pricing).toMatchObject({
			payer: "publisher",
			scope: "selected-sales-node",
			replicaFeeToPublisher: 0,
			replicaSettlement: "within-sales-node-fee",
			redownloadFee: 0,
			retryFee: 0,
			failoverFee: 0,
		});
		if (pricing.model === "fixed")
			expect(pricing).toMatchObject({ amountMinor: 200, currency: "EUR", unit: "publication" });
		if (pricing.model === "percentage")
			expect(pricing).toMatchObject({
				basisPoints: 500,
				basis: "copy-sale-excluding-taxes-and-refunds",
			});
	}
});

it("rejects fractional minor units, invalid currency codes, rates and revisions", () => {
	expect(() => declarePricing({ revision: 0, model: "free" })).toThrow();
	expect(() =>
		declarePricing({ revision: 1, model: "fixed", currency: "EUR", amountMinor: 0.1 }),
	).toThrow();
	expect(() =>
		declarePricing({ revision: 1, model: "fixed", currency: "€", amountMinor: 1 }),
	).toThrow();
	for (const basisPoints of [-1, 0, 0.1, 10001]) {
		expect(() => declarePricing({ revision: 1, model: "percentage", basisPoints })).toThrow();
	}
});
