import { expect, it, vi } from "vite-plus/test";
import { createReadiness, telemetryResponse } from "../src/telemetry.ts";

it("coalesces requests, caches outages for ten seconds and recovers", async () => {
	vi.useFakeTimers();
	try {
		const head = vi.fn().mockRejectedValueOnce(new Error("private")).mockResolvedValue(null);
		const check = createReadiness(head);
		expect(await Promise.all([check(), check()])).toEqual([false, false]);
		expect(head).toHaveBeenCalledWith("verification/readiness");
		vi.advanceTimersByTime(9999);
		const ready = await check();
		expect(head).toHaveBeenCalledTimes(1);
		const response = telemetryResponse("/readyz", ready, false, {});
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ ready: false });
		const metrics = telemetryResponse("/metrics", ready, false, {});
		expect(metrics.status).toBe(200);
		expect(await metrics.text()).toBe(
			"# TYPE dottape_node_live gauge\ndottape_node_live 1\n# TYPE dottape_node_ready gauge\ndottape_node_ready 0\n",
		);
		vi.advanceTimersByTime(1);
		expect(await check()).toBe(true);
		expect(head).toHaveBeenCalledTimes(2);
	} finally {
		vi.useRealTimers();
	}
});

it("bounds a stalled HEAD and ignores late success", async () => {
	vi.useFakeTimers();
	try {
		const stalled = Promise.withResolvers<null>();
		const check = createReadiness(() => stalled.promise);
		const first = check();
		vi.advanceTimersByTime(1000);
		const second = check();
		vi.advanceTimersByTime(1000);
		expect(await Promise.all([first, second])).toEqual([false, false]);
		stalled.resolve(null);
		expect(await check()).toBe(false);
	} finally {
		vi.useRealTimers();
	}
});
