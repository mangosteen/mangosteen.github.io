import { digest } from "./install.mjs";
import { state, getFiles, lacksStorageSpace, packFailure } from "./storage.mjs";
import { zipEntries } from "./zip.mjs";
import { openEngine } from "./engine-client.mjs";
let busy = false, controller;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function yieldToAudio() {
    while (busy) { controller.signal.throwIfAborted(); await sleep(100); }
    controller.signal.throwIfAborted();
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
        if (!entry) throw Error("警用包缺少 " + name + "，请选择完整的 " + manifest.version + " ZIP");
        if (entry.size !== file.size)
            throw Error(name + " 大小不符，请重新下载 " + manifest.version + " ZIP");
    }
    for (const file of manifest.files) {
        const name = file.path.split("/")[1];
        const entry = entries.get(name);
        context.stage = "getFileHandle";
        const handle = await root.getFileHandle(file.sha256, {create:true});
        context.stage = "createSyncAccessHandle";
        const disk = await handle.createSyncAccessHandle();
        let reader;
        try {
            postMessage({status:"校验 " + name});
            reader = (await entry.stream()).getReader();
            let offset = 0, filled = 0;
            const block = new Uint8Array(manifest.chunkSize);
            const existing = new Uint8Array(manifest.chunkSize);
            while (true) {
                await yieldToAudio();
                context.stage = "read ZIP";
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
                        context.stage = "read";
                        if (disk.read(old, {at:offset}) !== filled ||
                            await digest(old) !== file.blocks[offset / manifest.chunkSize]) {
                            context.stage = "write";
                            if (disk.write(bytes, {at:offset}) !== filled) throw Error("导入写入失败");
                        }
                        offset += filled; filled = 0;
                    }
                }
            }
            if (offset !== file.size) throw Error("ZIP 文件不完整：" + name);
            context.stage = "getSize";
            if (await disk.getSize() !== offset) {
                context.stage = "truncate";
                await disk.truncate(offset);
            }
            context.stage = "flush";
            await disk.flush();
        } finally {
            try { await disk.close(); }
            catch (error) { context.stage = "close"; throw error; }
            await reader?.cancel().catch(() => {});
        }
    }
}
const context = {stage:"lock"};
self.onmessage = async ({data}) => {
    if ("busy" in data) { busy = data.busy; return; }
    if (data.pause) { controller?.abort(); return; }
    if (controller) return;
    controller = new AbortController();
    context.stage = "manifest";
    context.space = null;
    try {
        await navigator.locks.request("install-police", {ifAvailable:true}, async lock => {
            if (!lock) throw Error("另一个页面正在管理警用包");
            const manifest = await (await fetch("./police.json", {signal:controller.signal})).json();
            context.stage = "getDirectory";
            const root = await navigator.storage.getDirectory();
            context.stage = "read state";
            const installed = await state("police");
            if (data.remove) {
                context.stage = "remove";
                await state("police", null);
                for (const name of new Set([...manifest.files, ...(installed?.files || [])].map(f => f.sha256).concat(manifest.version + ".zip")))
                    try { await root.removeEntry(name); } catch (e) { if (e.name !== "NotFoundError") throw e; }
                await state("ranges-" + manifest.version, []);
                return;
            }
            context.stage = "check files";
            const targets = manifest.files.map(f => [f.sha256, f.size]);
            let remaining = 0;
            for (const [name, size] of targets) {
                let existing = 0;
                try { existing = (await (await root.getFileHandle(name)).getFile()).size; }
                catch (e) { if (e.name !== "NotFoundError") throw e; }
                remaining += Math.max(0, size - existing);
            }
            if (await lacksStorageSpace(remaining, context))
                throw Error("存储空间不足，请释放空间后重新导入");
            context.stage = "open ZIP";
            const zip = localArchive(data.fileSize, manifest.chunkSize);
            await unpack(root, zip, manifest);
            context.stage = "verify engine";
            const files = await getFiles(manifest);
            const worker = await openEngine(files, 11025, 1, ["police"], controller.signal);
            worker.terminate();
            await yieldToAudio();
            context.stage = "save state";
            await state("police", manifest);
            context.stage = "cleanup";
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
        const message = e.name === "UnknownError" ? "警用包处理失败，请检查可用存储空间，或更新系统后重试" : String(e);
        postMessage({...packFailure(e, context), error:controller.signal.aborted ? "已暂停" : message});
    } finally { controller = null; }
};
