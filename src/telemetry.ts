export const telemetry = {
	health: "/healthz",
	ready: "/readyz",
	metrics: "/metrics",
	format: "prometheus-0.0.4",
};

const ttl = 10_000;
const budget = 2_000;

// Keep only a boolean or its pending result in the isolate. Each waiter owns
// its timer in case the request that started the R2 operation disconnects.
export function createReadiness(head: (key: string) => Promise<unknown>) {
	let probe: { started: number; result: Promise<boolean> | boolean } | undefined;
	return async () => {
		const now = Date.now();
		if (!probe || now - probe.started >= ttl) {
			probe = {
				started: now,
				result: Promise.resolve()
					.then(() => head("verification/readiness"))
					.then(
						() => true,
						() => false,
					),
			};
		}
		const current = probe;
		if (typeof current.result === "boolean") return current.result;
		const remaining = budget - (now - current.started);
		if (remaining <= 0) {
			current.result = false;
			return false;
		}
		let timer: ReturnType<typeof setTimeout> | null = null;
		const deadline = new Promise<boolean>((resolve) => {
			timer = setTimeout(() => resolve(false), remaining);
		});
		const ready = await Promise.race([current.result, deadline]);
		clearTimeout(timer);
		if (typeof current.result !== "boolean") current.result = ready;
		return current.result;
	};
}

export function telemetryResponse(
	path: string,
	ready: boolean,
	head: boolean,
	headers: Record<string, string>,
) {
	if (path === telemetry.ready) {
		return new Response(head ? null : JSON.stringify({ ready }), {
			status: ready ? 200 : 503,
			headers: { ...headers, "Content-Type": "application/json; charset=utf-8" },
		});
	}
	const body = [
		"# TYPE dottape_node_live gauge",
		"dottape_node_live 1",
		"# TYPE dottape_node_ready gauge",
		"dottape_node_ready " + Number(ready),
		"",
	].join("\n");
	return new Response(head ? null : body, {
		headers: { ...headers, "Content-Type": "text/plain; version=0.0.4; charset=utf-8" },
	});
}
