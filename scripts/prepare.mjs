// Operator-side helper. Reads one local archive and writes a local release record.
// No network access. The caller must validate the archive and clear all rights.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";

const file = process.argv[2];
if (!file?.endsWith(".tape") || process.argv.length !== 3) {
	throw new Error("Usage: node scripts/prepare.mjs /path/to/authorized.tape");
}

const digest = createHash("sha256");
// This is the storage validator for a single-part PUT, not the integrity proof.
const validator = createHash("md5");
let bytes = 0;
for await (const chunk of createReadStream(file)) {
	bytes += chunk.length;
	if (bytes > 256 * 1024 * 1024) throw new Error("Over the v0.1 archive limit");
	digest.update(chunk);
	validator.update(chunk);
}
if (!bytes) throw new Error("Empty archive");
const sha256 = digest.digest("hex");
const release = { sha256, bytes, etag: validator.digest("hex") };
await mkdir(".release", { recursive: true });
await writeFile(`.release/${sha256}.json`, JSON.stringify(release) + "\n");
console.log(sha256);
