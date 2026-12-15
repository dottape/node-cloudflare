// Run from the repository root. No network access or Cloudflare credentials.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { archive, release } from "./admission-fixture.ts";

if (process.argv.length !== 2) throw new Error("Paste the public challenge on stdin only.");
if (
	archive.length !== release.bytes ||
	createHash("sha256").update(archive).digest("hex") !== release.sha256 ||
	createHash("md5").update(archive).digest("hex") !== release.etag
)
	throw new Error("Invalid node-check fixture");

const input = createInterface({ input: process.stdin });
if (process.stdin.isTTY) console.error("Paste the public 64-character proof, then press Enter.");
const { value: proof } = await input[Symbol.asyncIterator]().next();
input.close();
if (typeof proof !== "string" || !/^[0-9a-f]{64}$/.test(proof)) throw new Error("Invalid proof");
await mkdir(".release", { recursive: true });
const dir = await mkdtemp(".release/admission-");
await writeFile(dir + "/domain.txt", proof, { mode: 0o600 });
await writeFile(dir + "/node-check.tape", archive);
await writeFile(dir + "/node-check.json", JSON.stringify(release));
console.log(dir);
