// Verify the shipped patch against the old, immutable chunks and the new full ZIP.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {applyDelta} from "../radio-update.mjs";
import {digest} from "../install.mjs";
import {zipEntries} from "../zip.mjs";

const legacy = new URL("../packs/base/", import.meta.url);
const release = new URL("../base/v2.2.5.2/", import.meta.url);
const read = (root, path) => readFile(new URL(path, root));
const previous = JSON.parse(await read(legacy, "manifest.json"));
const target = JSON.parse(await read(release, "manifest.json"));
assert.equal(previous.version, target.patch.version);
const update = await read(release, target.patch.url);
assert.equal(await digest(update), target.patch.sha256);
assert.equal(update.length, target.patch.size);
const patch = await zipEntries(new Blob([update]));
const archive = await zipEntries(new Blob([await read(release, target.archiveUrl)]));
for (const file of target.files) {
    const old = previous.files.find(entry => entry.path === file.path);
    const source = Buffer.concat(await Promise.all(old.chunks.map(chunk => read(legacy, chunk.sha256))));
    assert.equal(await digest(source), old.sha256);
    let result = source;
    if (old.sha256 !== file.sha256) {
        const entry = patch.get(file.path);
        const data = await new Response(await entry.stream()).arrayBuffer();
        result = applyDelta(source, new Uint8Array(data), file.size);
        assert.throws(() => applyDelta(source, new Uint8Array(data, 0, 1), file.size));
    }
    assert.equal(await digest(result), file.sha256);
    const full = await new Response(await archive.get(file.path).stream()).arrayBuffer();
    assert.equal(await digest(full), file.sha256);
    console.log("PASS", file.path);
}
