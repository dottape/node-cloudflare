# DotTape node on Cloudflare

Serve authorized public `.tape` files from a private R2 bucket through a read-only Cloudflare Worker. A new node starts empty. Uploading an archive alone leaves it inaccessible until the operator publishes its release record.

[Apply to the registry](https://dottape.dev/nodes/) · [Network](https://network.dottape.dev/) · [Catalog](https://registry.dottape.dev/) · [Downloads by node](https://stats.dottape.dev/#nodes) · [Federation RFC](https://dottape.dev/rfc/0002/) · [Source format](https://github.com/dottape/dottape.dev)

![Release record, node storage check and public cassette download](docs/node-blueprint.svg)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/dottape/node-cloudflare)

**Experimental template for public review.** Deployment creates resources in your Cloudflare account and may incur charges. Use **Use this template** on GitHub for a separate repository. Code and documentation licenses are pending. No license to distribute recordings is included.

## How a release becomes available

The publisher clears distribution rights and chooses an operator. The operator validates the archive and writes both objects. The registry can list approved copies. A listener can download from any eligible replica, then verify the complete file against a trusted digest in a compatible reader.

The Worker treats [v0.1](https://dottape.dev/spec/v0.1/) and experimental [v0.2 portable-alpha1](https://dottape.dev/spec/v0.2/) archives as opaque bytes. It neither parses the manifest nor decodes audio. The [reference deployments](#reference-demo-deployments) allow only three pinned v0.1 demos. The general template has no upload route, bucket listing, default tape or player requirement.

```mermaid
flowchart TD
    A["Request a public archive by SHA-256"] --> B{"Release record present?"}
    B -->|No| C["404 · No public copy"]
    B -->|Yes| D{"Valid record and matching size and ETag?"}
    D -->|No| E["503 · Withhold the file"]
    D -->|Yes| F["Stream the requested bytes from private R2"]
    F --> G["Reader verifies the complete archive"]
```

## What this node does

| Request                                     | Behaviour                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `GET /healthz`                              | Worker liveness only                                                                                               |
| `GET /readyz`                               | R2 reachable (200) or unavailable (503)                                                                            |
| `GET /metrics`                              | Prometheus 0.0.4 text with two gauges, HTTP 200 even during an R2 outage                                           |
| `GET /.well-known/dottape-node.json`        | Experimental capability description. No registration or availability claim                                         |
| `GET /.well-known/dottape-verification.txt` | Optional public domain challenge. Missing or invalid challenges return 404                                         |
| `GET /tapes/<sha256>.tape`                  | Full archive or one HTTP byte range. Use the lowercase SHA-256 of the entire ZIP, distinct from the edition digest |
| `HEAD`                                      | Same public resources without response bodies                                                                      |

Other read paths return 404. Writes return 405. A missing release is unavailable. Inconsistent release metadata or a failed storage check returns 503. Requests do not receive object metadata, private credentials or a directory of releases.

## Run locally

Use Node.js 24.22 or a compatible version in `package.json`, with npm. The pinned development tools come from Cloudflare's `cf init` workflow. No Cloudflare login is needed for local tests.

```sh
npm ci
npm run check
npm test -- --run
npm run build
npx cf deploy --dry-run
npm run dev -- -- --host 127.0.0.1 --port 8894 --strictPort
```

From another terminal, try `curl http://127.0.0.1:8894/.well-known/dottape-node.json`. The endpoint describes the node even when no tapes are available. For a local read test, use only a public file you are entitled to distribute. Validate its format, credits and permissions separately. Run these commands from the repository root with the default Worker name.

```sh
set -eu
FILE=/path/to/authorized.tape
HASH=$(node scripts/prepare.mjs "$FILE")
BUCKET=TAPES-dottape-node
URL="http://127.0.0.1:8894/tapes/$HASH.tape"
npx cf r2 objects put "public/$HASH.tape" --bucket-name "$BUCKET" --local --file "$FILE"
curl -I "$URL" # 404 until the operator publishes the release record
npx cf r2 objects put "published/$HASH.json" --bucket-name "$BUCKET" --local --file ".release/$HASH.json"
curl -fsS "$URL" -o .release/download.tape
cmp "$FILE" .release/download.tape
curl -fsS -D - -H 'Range: bytes=0-99' "$URL" -o .release/first-block
npx cf r2 objects delete "published/$HASH.json" --bucket-name "$BUCKET" --local --force
curl -I "$URL" # 404 again
```

The helper hashes one file up to 256 MiB and writes local metadata. It neither validates a ZIP nor sends data. `TAPES-dottape-node` is the local simulation name for the default configuration. If you rename the Worker, check the local R2 binding in the development server.

## Apply to the DotTape registry

Use the default Worker on a dedicated public HTTPS hostname with its own private bucket. Set your [pricing](src/pricing.ts) before deployment. The managed DotTape and Unstream demo nodes already have separate grants and do not use this process.

1. Sign in at [Node applications](https://dottape.dev/nodes/) with a verified account. Enter the operator name and bare HTTPS origin. Use the final hostname without a path, query, redirect or custom port.
2. Generate a proof and complete the check within **15 minutes**. Run the helper below from the repository root and paste the public proof at its prompt. It reads one line from stdin, validates 64 lowercase hex characters, and prepares three local files in a new ignored directory. No credentials or network access are needed for this step.

```sh
DIR=$(node scripts/admission.mjs) &&
HASH=a85830d668be3f176107a77978b31df30c695c9df88f0cb465e5b6fb97c4e375
```

3. Stop if the helper reported an error. Confirm the Cloudflare account and actual R2 bucket name. The next commands **write to remote R2**. Use empty keys and stop on any error. The second PUT exposes a 427-byte silent test tape (`node-check.tape`) with one second per side. The final PUT exposes only the public proof. Use single-part uploads.

```sh
BUCKET=your-dedicated-node-bucket
npx cf r2 objects put "public/$HASH.tape" --bucket-name "$BUCKET" --file "$DIR/node-check.tape" &&
npx cf r2 objects put "published/$HASH.json" --bucket-name "$BUCKET" --file "$DIR/node-check.json" &&
npx cf r2 objects put verification/domain.txt --bucket-name "$BUCKET" --file "$DIR/domain.txt"
```

4. Choose **Check my node**. The registry checks the proof, descriptor and pricing, both health endpoints, metrics, SHA-256 and the last 32 bytes. A new proof invalidates the previous one. If you replace it, update only `verification/domain.txt` from the new directory. Allow one minute between proofs.
5. Once the application is **Under review**, or if you abandon the check, remove only the three objects you created. Remove the release record before the archive.

```sh
npx cf r2 objects delete verification/domain.txt --bucket-name "$BUCKET" --force &&
npx cf r2 objects delete "published/$HASH.json" --bucket-name "$BUCKET" --force &&
npx cf r2 objects delete "public/$HASH.tape" --bucket-name "$BUCKET" --force
```

A different account reviews the operator and terms within a seven-day window. Approval records the operator and origin privately for 30 days without automatic renewal. You can withdraw from the same console. A reviewer can revoke admission. Public listing, replica authorization for each edition and delivery reporting remain separate decisions.

## Prove control of a node origin

A registry can issue a random public challenge for one operator, node and exact HTTPS origin. Place only that challenge in the private bucket at `verification/domain.txt`. The Worker serves exactly 64 lowercase hexadecimal characters without a newline. Use a dedicated bucket and hostname for each node. A verifier should check the exact URL without redirects, expire challenges and accept each only once. Remove the object once checked. Control of a hostname does not confer publication rights, authorize a player to embed another site or prove custody of a tape.

For a **local simulation** with the development server running, generate a test challenge in place of a registry-issued value. Never use a credential or signing key.

```sh
mkdir -p .release
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > .release/domain.txt
npx cf r2 objects put verification/domain.txt --bucket-name TAPES-dottape-node --local --file .release/domain.txt
curl -fsS http://127.0.0.1:8894/.well-known/dottape-verification.txt | cmp - .release/domain.txt
npx cf r2 objects delete verification/domain.txt --bucket-name TAPES-dottape-node --local --force
```

## Monitor another operator’s node

Read the `telemetry` field at `/.well-known/dottape-node.json` on a previously approved origin. Use only its fixed relative paths. `/healthz` returns `{"ok":true}` without accessing storage. `/readyz` returns `{"ready":true}` when an R2 HEAD of the fixed key `verification/readiness` succeeds, even when the object is absent. An error or a two-second timeout yields `{"ready":false}`. Neither response proves that an edition is available. Verify each authorized replica separately against the trusted archive digest.

`/metrics` returns two unlabeled [Prometheus text gauges](https://prometheus.io/docs/instrumenting/exposition_formats/), `dottape_node_live 1` and `dottape_node_ready 0` or `1`. A failed scrape means status unknown. The Worker emits no identifiers, playback events, logs or traces through these endpoints. It never pushes to a collector. The hosting platform may separately record requests.

Each scrape consumes a Worker request. Both storage-aware routes share one probe per ten-second window within a warm isolate, including concurrent requests and failures. Cold starts and other isolates can increase R2 operations. Apply rate limits at the edge and budget for public traffic.

For a local test, use an OpenTelemetry Collector distribution containing the [Prometheus receiver](https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/main/receiver/prometheusreceiver) and debug exporter on the same host as the local Worker. The example prints metrics locally. For production, select an approved HTTPS target and configure the operator’s own metrics backend.

```yaml
receivers:
  prometheus:
    config:
      scrape_configs:
        - job_name: dottape
          scrape_interval: 60s
          scrape_timeout: 5s
          follow_redirects: false
          static_configs:
            - targets: ["127.0.0.1:8894"]
exporters:
  debug:
    verbosity: detailed
service:
  pipelines:
    metrics:
      receivers: [prometheus]
      exporters: [debug]
```

## Declare your service fee

Edit `policy` in [src/pricing.ts](src/pricing.ts) and increase the positive integer revision when changing terms. The default is free. Choose one model per revision. It applies only when the publisher selects this operator as the sole sales node for an edition.

| Example policy                                                     | Effect on the publisher                                                                                           |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `{revision: 1, model: "free"}`                                     | No service fee. DotTape uses this policy                                                                          |
| `{revision: 2, model: "fixed", currency: "EUR", amountMinor: 200}` | €2 once per accepted publication on this node. Use an ISO 4217 currency code and its minor units                  |
| `{revision: 3, model: "percentage", basisPoints: 500}`             | 5% per sold copy, excluding taxes and refunds. €8 net gives €0.40. Recalculate if a refund changes the net amount |

### One sales node, one fee

The discovery response scopes every offer to `pricing.scope = "selected-sales-node"`. A node serving as a replica charges the publisher zero (`replicaFeeToPublisher`), even if it advertises a percentage for its own sales. The buyer can choose a download source without changing the sale or its split. Retries, resuming, re-downloading and switching replicas never incur a new fee.

The sales node agrees replica shares before publication, paid from its own fee (`replicaSettlement = "within-sales-node-fee"`). On a €10 net sale at 5%, the publisher keeps €9.50. A possible split of the €0.50 fee pays the sales node €0.30 and two replicas €0.10 each. This example does not set a default split. Shares cannot exceed the fee. A free node must arrange separate funding or use voluntary replicas.

Keep the publisher's acceptance, the selected operator, exact terms, revision and agreed shares outside the public bucket. Preserve prior agreements. Record each sale once by its unique ID, even across failover. Apply only the adjustment after a refund, using the original terms. A fixed publication fee does not recur on each sale. Keep artist pricing and any network fees separate.

The template declares terms only. It never takes a payment, records a sale, settles shares or enforces a paywall. Do not infer consent from discovery, replication or a download.

## Reference demo deployments

The default configuration remains a general-purpose replica. Two explicit modes are reserved for the reference operators. Each uses a separate pre-existing private R2 bucket with public bucket access disabled. The Worker serves its production hostname only, with Workers.dev and preview URLs disabled.

| Mode            | Worker               | Hostname             | Bucket                  |
| --------------- | -------------------- | -------------------- | ----------------------- |
| `dottape-demo`  | `dottape-demo-node`  | `tapes.dottape.dev`  | `dottape-public-demos`  |
| `unstream-demo` | `unstream-demo-node` | `tapes.unstream.app` | `unstream-public-demos` |

Both use [the restricted entrypoint](src/demos.ts). Only _Harbour Lights_, its illustrated edition and _On the way home_ are eligible. Each still needs the exact archive and release record described above, uploaded separately to each bucket via single-part PUTs. A fourth release record cannot add another tape. Remove the release record to withdraw a demo. Keep user content out of both buckets.

### Count full public deliveries

Only the two configured demo nodes report deliveries. The generic template sends no reports. For a released, pinned archive, a successful full GET stream triggers one signed POST to `https://api.dottape.dev/api/analytics/delivery`. HEAD, Range (even a full fallback), failed transfers and requests with `X-DotTape-Probe: 1` are excluded. Set that header on technical checks. The counter measures completed server responses. It cannot tell who saved a file or played a track. A repeat download may count again.

Each report includes only the node origin, archive SHA-256, Unix time in milliseconds, fresh random nonce and HMAC-SHA256 signature. The demo node uses its own domain proof key with a distinct `dottape-delivery-v1` message prefix. It forwards no client headers, address or listener ID. The node streams the file once and reports in the background with a three-second timeout and no retry. Missed reports can undercount deliveries. Public totals follow the [weekly aggregation policy](https://dottape.dev/open-analytics/).

[Open Analytics Live](https://stats.dottape.dev/#nodes) shows each eligible node’s complete downloads and share for the selected period. A delivery does not establish a play. [Plays by player](https://stats.dottape.dev/#players) count separately with consent, including recognized public copies opened locally. See [counting rules](https://dottape.dev/open-analytics/) and [privacy](https://dottape.dev/privacy/).

### Renew domain control

The [registry monitor](https://github.com/dottape/dottape.dev/blob/main/scripts/federation/production.md) checks demo node health and archive ranges every five minutes and complete hashes hourly. At activation and within seven days of expiry, renewal requires a fresh proof and new full-file checks. The registry can extend matching, unexpired managed grants for 30 days. A failed check leaves the original deadline in force. An expired grant or a different operator or domain needs a new review.

```mermaid
sequenceDiagram
    participant R as Registry
    participant N as Approved demo node
    R->>N: Fresh challenge over HTTPS
    N-->>R: Domain proof
    R->>R: Verify the proof for this origin
    R->>N: Fetch each pinned archive as a probe
    N-->>R: Complete bytes
    R->>R: Check hashes and current grants before renewal
```

Only the two demo modes support automated proof renewal. The registry requests `GET /.well-known/dottape-verification.txt?challenge=<nonce>` directly on the configured HTTPS origin. Use a fresh, random, single-use 64-character lowercase hexadecimal nonce. The Worker accepts exactly one canonical query and responds with 64 lowercase hexadecimal characters, no trailing newline and `Cache-Control: no-store`. Invalid queries, a mismatched origin or a missing or invalid secret return 404. A request without a query keeps the separate static R2 flow.

The HMAC-SHA256 key is the literal UTF-8 encoding of `DOMAIN_PROOF_KEY`, exactly 64 lowercase hexadecimal characters. Do not hex-decode it. Sign the UTF-8 bytes of the following three lines with LF separators and **no final newline**. Replace the placeholders with the configured HTTPS origin without a trailing slash and the nonce.

```text
dottape-node-proof-v1
<origin>
<nonce>
```

The registry must bind the challenge to one node and origin, reject redirects, compare the response in constant time and reject expired or reused challenges. This endpoint is stateless. The proof does not authorize distribution or certify availability.

Use a separate secret per node, shared only with the verifier. Prepare a private JSON file outside the repository per operator, with the single property `DOMAIN_PROOF_KEY`. Supply its path via `DOTTAPE_PROOF_FILE` or `UNSTREAM_PROOF_FILE` below. Never include a key in the URL or in the Worker source. Review the build locally without provisioning or deploying anything.

```sh
npx cf deploy --mode dottape-demo --no-provision --secrets-file "$DOTTAPE_PROOF_FILE" --dry-run
npx cf deploy --mode unstream-demo --no-provision --secrets-file "$UNSTREAM_PROOF_FILE" --dry-run
```

For an authorized release remove only `--dry-run` from the intended command. Confirm the mode before every deploy. Deployment applies the custom domain. Build each mode separately and avoid reusing prebuilt output from the other operator.

## Deploy and operate

1. Review costs and [Cloudflare deployment options](https://developers.cloudflare.com/workers/platform/deploy-buttons/). Pick a unique Worker name in `cloudflare.config.ts` before using the CLI. Keep R2 public access disabled, including `r2.dev`. Do not reuse a bucket containing private data.
2. Use the deploy button **or**, after the local checks, run `npx cf auth login` and `npm run deploy` in your own project. These steps affect a real account. The R2 binding requests a new bucket at first deployment. For an existing dedicated bucket, use `bindings.r2({ name: "your-bucket-name" })`. Verify the binding, account and public Worker hostname. No custom domain is required.
3. For an approved release, use the actual bucket name, a separately authorized operator credential and the same two PUT commands **without** `--local`. Treat writing the second object as public distribution. Never commit credentials or archives. Pin the exact bytes with a single-part PUT. The release record checks the length and R2 ETag for a storage mismatch. It does not authenticate a publisher. SHA-256 verification against independent trusted evidence stays with the client.
4. Verify the full file and a byte range via the deployed HTTPS origin. Confirm that an unlisted object returns 404. Keep caching disabled and monitor usage. Every download can consume R2 operations. Protect the endpoint with a rate limit appropriate to your account.
5. For withdrawal, delete the release record first on each authorized node, verify 404, then handle the underlying object according to retention policy. Do not overwrite an existing digest with changed bytes. A withdrawal cannot recall completed downloads or stop every stream already in progress.

The public endpoints support cross-origin reads without credentials. A preflight request is answered with 204. Invalid or multiple byte ranges return 416. A stale `If-Range` triggers a complete response. Clients must replace partial bytes in that case.

## Limits

This is a distribution component for [DotTape federation](https://dottape.dev/rfc/0002/). A deployment is not an enrolled or verified federation member. It does not sign a registry, clear rights, inspect the audio, issue tokens or enforce private grants. Keep private copies, invitations, dedications, restricted streams and personal data elsewhere. Never use a secret URL as authorization.

Two installations on the same infrastructure can fail together. Test each path with the other unavailable, including independent discovery and trusted file hashes. Verify the complete download against a trusted digest and validate the cassette in a compatible reader. A digest supplied by the same server cannot establish authorship.

## Contribute

Read the [roadmap](https://dottape.dev/roadmap/) and [governance](https://dottape.dev/governance/). Bring a replica failure, an availability test or a pricing question to the [RFC 0002 discussion](https://dottape.dev/rfc/0002/#discussion) or [DotTape Community](https://dottape.dev/community/). Use synthetic examples and keep credentials, private archives and request logs out of public discussions.
