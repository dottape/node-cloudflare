type Terms =
	| { model: "free" }
	| { model: "fixed"; currency: string; amountMinor: number }
	| { model: "percentage"; basisPoints: number };

// Edit this declaration before deployment. Increment revision for every change.
export const policy: Terms & { revision: number } = { model: "free", revision: 2 };

function positive(n: number) {
	return Number.isSafeInteger(n) && n > 0;
}

// Publish only defined fields. No fees are collected by this Worker.
export function declarePricing(terms: Terms & { revision: number }) {
	if (!positive(terms.revision)) throw new Error("Invalid pricing revision");
	const common = {
		revision: terms.revision,
		payer: "publisher",
		scope: "selected-sales-node",
		replicaFeeToPublisher: 0,
		replicaSettlement: "within-sales-node-fee",
		redownloadFee: 0,
		failoverFee: 0,
		retryFee: 0,
	};
	switch (terms.model) {
		case "free":
			return { ...common, model: terms.model };
		case "fixed":
			if (!positive(terms.amountMinor) || !/^[A-Z]{3}$/.test(terms.currency))
				throw new Error("Invalid fixed fee");
			return {
				...common,
				model: terms.model,
				currency: terms.currency,
				amountMinor: terms.amountMinor,
				unit: "publication",
			};
		case "percentage":
			if (!positive(terms.basisPoints) || terms.basisPoints > 10000)
				throw new Error("Invalid percentage");
			return {
				...common,
				model: terms.model,
				basisPoints: terms.basisPoints,
				basis: "copy-sale-excluding-taxes-and-refunds",
			};
		default:
			throw new Error("Unknown pricing model");
	}
}
