const utf8 = new TextEncoder();
const hex = (bytes: Uint8Array) =>
	Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

async function report(origin: string, archive: string, secret: string) {
	const time = Date.now();
	const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
	const key = await crypto.subtle.importKey(
		"raw",
		utf8.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const message = utf8.encode(`dottape-delivery-v1\n${origin}\n${archive}\n${time}\n${nonce}`);
	const signature = hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, message)));
	const response = await fetch("https://api.dottape.dev/api/analytics/delivery", {
		method: "POST",
		redirect: "manual",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ origin, archive, time, nonce, signature }),
		signal: AbortSignal.timeout(3000),
	});
	await response.body?.cancel();
}

// The restricted handler has already checked the release marker and the R2 object.
// Pass bytes through once, with backpressure, preserving the fixed response length.
export function countDelivery(
	request: Request,
	response: Response,
	pins: ReadonlyMap<string, { bytes: number }>,
	origin?: string,
	secret?: string,
	ctx?: Pick<ExecutionContext, "waitUntil">,
) {
	if (
		!ctx ||
		!secret ||
		!/^[0-9a-f]{64}$/.test(secret) ||
		(origin !== "https://tapes.dottape.dev" && origin !== "https://tapes.unstream.app") ||
		request.method !== "GET" ||
		request.headers.has("Range") ||
		request.headers.get("X-DotTape-Probe") === "1" ||
		response.status !== 200 ||
		!response.body
	)
		return response;
	const url = new URL(request.url);
	const archive = /^\/tapes\/([a-f0-9]{64})\.tape$/.exec(url.pathname)?.[1];
	const pin = archive && pins.get(archive);
	if (
		url.origin !== origin ||
		!archive ||
		!pin ||
		response.headers.get("Content-Length") !== String(pin.bytes)
	)
		return response;
	const { readable, writable } = new FixedLengthStream(pin.bytes);
	// workerd can resolve pipeTo() before the reader detects a short stream.
	// Count bytes as they move, without cloning or buffering the entire archive.
	const source = response.body.getReader();
	const target = writable.getWriter();
	async function transfer() {
		let sent = 0;
		try {
			for (;;) {
				const chunk = await source.read();
				if (chunk.done) break;
				await target.write(chunk.value);
				sent += chunk.value.byteLength;
			}
			await target.close();
			return sent;
		} catch (error) {
			await Promise.allSettled([source.cancel(error), target.abort(error)]);
			return 0;
		}
	}
	ctx.waitUntil(
		transfer()
			.then((sent) => (sent === pin.bytes ? report(origin, archive, secret) : undefined))
			.catch(() => {
				// Reports are best-effort. Never retry a failed submission.
			}),
	);
	return new Response(readable, response);
}
