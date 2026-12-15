import { digest } from "./install.mjs";
import { state, getFiles, lacksStorageSpace } from "./storage.mjs";
import { zipEntries } from "./zip.mjs";
import { fetchRange } from "./range.mjs";
import { openEngine } from "./engine-client.mjs";
let busy = false, controller;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function yieldToAudio() {
    while (busy) { controller.signal.throwIfAborted(); await sleep(100); }
    controller.signal.throwIfAborted();
}
async function download(root, manifest) {
    const handle = await root.getFileHandle(manifest.version + ".zip", {create:true});
    const disk = await handle.createSyncAccessHandle();
    const saved = await state("ranges-" + manifest.version) || [];
    try {
        for (let offset = 0, index = 0; offset < manifest.zipSize; offset += manifest.chunkSize, index++) {
            await yieldToAudio();
            const size = Math.min(manifest.chunkSize, manifest.zipSize - offset);
            const data = new Uint8Array(size);
            const expected = manifest.ranges[index];
            if (!expected) throw Error("警用包分段清单不完整");
            if (disk.read(data, {at:offset}) !== size || await digest(data) !== expected) {
                const bytes = await fetchRange(manifest.url, offset, offset + size - 1,
                    manifest.zipSize, controller.signal);
                if (await digest(bytes) !== expected) throw Error("警用下载分段校验失败，请重试");
                if (disk.write(bytes, {at:offset}) !== size) throw Error("下载写入失败");
                disk.flush();
                saved[index] = true;
                await state("ranges-" + manifest.version, saved);
            }
            postMessage({status:"下载 " + Math.floor((offset + size) / manifest.zipSize * 100) + "%"});
        }
        disk.truncate(manifest.zipSize);
    } finally { disk.close(); }
    return handle.getFile();
}
// Keep the selected File in the page. Only transfer bounded slices to this worker.
function localArchive(size, chunkSize) {
    function read(start, end) {
        controller.signal.throwIfAborted();
        return new Promise((resolve, reject) => {
            const {port1, port2} = new MessageChannel();
            port1.onmessage = ({data}) => {
                port1.close();
                if (data.error) reject(Error(data.error));
                else resolve(data.bytes);
            };
            postMessage({read:{start, end, port:port2}}, [port2]);
        });
    }
    return {size, slice(start, end) {
        end = Math.min(end, size);
        return {
            arrayBuffer:() => read(start, end),
            stream:() => new ReadableStream({
                async pull(stream) {
                    if (start >= end) return stream.close();
                    const next = Math.min(start + chunkSize, end);
                    stream.enqueue(new Uint8Array(await read(start, next)));
                    start = next;
                }
            })
        };
    }};
}

async function unpack(root, archive, manifest) {
    const entries = await zipEntries(archive);
    for (const file of manifest.files) {
        const name = file.path.split("/")[1];
        const entry = entries.get(name);
        if (!entry || entry.size !== file.size) throw Error("警用包版本或文件不匹配：" + name);
        const disk = await (await root.getFileHandle(file.sha256, {create:true})).createSyncAccessHandle();
        let reader;
        try {
            postMessage({status:"校验 " + name});
            reader = (await entry.stream()).getReader();
            let offset = 0, filled = 0;
            const block = new Uint8Array(manifest.chunkSize);
            const existing = new Uint8Array(manifest.chunkSize);
            while (true) {
                await yieldToAudio();
                const {value, done} = await reader.read();
                if (done) break;
                if (offset + filled + value.length > file.size) throw Error("ZIP 展开长度异常");
                let cursor = 0;
                while (cursor < value.length) {
                    const count = Math.min(block.length - filled, value.length - cursor);
                    block.set(value.subarray(cursor, cursor + count), filled);
                    filled += count; cursor += count;
                    if (filled === block.length || offset + filled === file.size) {
                        const bytes = block.subarray(0, filled);
                        if (await digest(bytes) !== file.blocks[offset / manifest.chunkSize])
                            throw Error("ZIP 内容校验失败：" + name);
                        const old = existing.subarray(0, filled);
                        if (disk.read(old, {at:offset}) !== filled ||
                            await digest(old) !== file.blocks[offset / manifest.chunkSize]) {
                            if (disk.write(bytes, {at:offset}) !== filled) throw Error("导入写入失败");
                        }
                        offset += filled; filled = 0;
                    }
                }
            }
            if (offset !== file.size) throw Error("ZIP 文件不完整：" + name);
            if (disk.getSize() !== offset) disk.truncate(offset);
            disk.flush();
        } finally {
            disk.close();
            await reader?.cancel().catch(() => {});
        }
    }
}
self.onmessage = async ({data}) => {
    if ("busy" in data) { busy = data.busy; return; }
    if (data.pause) { controller?.abort(); return; }
    if (controller) return;
    controller = new AbortController();
    try {
        await navigator.locks.request("install-police", {ifAvailable:true}, async lock => {
            if (!lock) throw Error("另一个页面正在管理警用包");
            const manifest = await (await fetch("./police.json", {signal:controller.signal})).json();
            const root = await navigator.storage.getDirectory();
            const installed = await state("police");
            if (data.remove) {
                await state("police", null);
                for (const name of new Set([...manifest.files, ...(installed?.files || [])].map(f => f.sha256).concat(manifest.version + ".zip")))
                    try { await root.removeEntry(name); } catch (e) { if (e.name !== "NotFoundError") throw e; }
                await state("ranges-" + manifest.version, []);
                return;
            }
            const targets = manifest.files.map(f => [f.sha256, f.size]);
            if (data.fileSize === undefined) targets.push([manifest.version + ".zip", manifest.zipSize]);
            let remaining = 0;
            for (const [name, size] of targets) {
                let existing = 0;
                try { existing = (await (await root.getFileHandle(name)).getFile()).size; }
                catch (e) { if (e.name !== "NotFoundError") throw e; }
                remaining += Math.max(0, size - existing);
            }
            if (await lacksStorageSpace(remaining))
                throw Error(data.fileSize === undefined ? "存储空间不足，请释放空间或从本地 ZIP 导入"
                    : "存储空间不足，请释放空间后重新导入");
            const zip = data.fileSize === undefined ? await download(root, manifest)
                : localArchive(data.fileSize, manifest.chunkSize);
            await unpack(root, zip, manifest);
            const files = await getFiles(manifest);
            const worker = await openEngine(files, 11025, 1, ["police"], controller.signal);
            worker.terminate();
            await yieldToAudio();
            await state("police", manifest);
            if (installed && installed.version !== manifest.version) {
                const keep = new Set(manifest.files.map(file => file.sha256));
                for (const file of installed.files) {
                    if (!keep.has(file.sha256)) {
                        try { await root.removeEntry(file.sha256); }
                        catch (e) { if (e.name !== "NotFoundError") throw e; }
                    }
                }
            }
            try { await root.removeEntry(manifest.version + ".zip"); }
            catch (e) { if (e.name !== "NotFoundError") throw e; }
            await state("ranges-" + manifest.version, []);
        });
        postMessage({done:true});
    } catch (e) {
        postMessage({error:controller.signal.aborted ? "已暂停" : String(e)});
    } finally { controller = null; }
};
