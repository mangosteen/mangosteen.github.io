import { digest } from "./install.mjs";
import {
    state, getFiles, lacksStorageSpace, packFailure, packDirectory, missingBytes,
    openPackDisk, removePackFile
} from "./storage.mjs?api=2";
import { zipEntries } from "./zip.mjs?api=2";
import { verifyPack } from "./engine-client.mjs?api=4";
let busy = false, controller;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function checkPause() {
    const {signal} = controller;
    if (signal.aborted) throw signal.reason || new DOMException("已暂停", "AbortError");
}
async function yieldToAudio() {
    while (busy) { checkPause(); await sleep(100); }
    checkPause();
}
// Keep the selected File in the page. Only transfer bounded slices to this worker.
function localArchive(size, chunkSize) {
    function read(start, end) {
        checkPause();
        return new Promise((resolve, reject) => {
            const {signal} = controller;
            const {port1, port2} = new MessageChannel();
            function pause() {
                port1.close();
                reject(signal.reason || new DOMException("已暂停", "AbortError"));
            }
            signal.addEventListener("abort", pause, {once:true});
            port1.onmessage = ({data}) => {
                signal.removeEventListener("abort", pause);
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
    context.stage = "validate ZIP headers";
    if (entries.has("radio/fp_index.bin") && !entries.has("dct.entries.bin"))
        throw Object.assign(Error("这是基础包或电台修复包，请在这里选择完整的警用包 police.zip"),
            {name:"WrongPackError"});
    for (const file of manifest.files) {
        const name = file.path.split("/")[1];
        const entry = entries.get(name);
        if (!entry) {
            if ([...entries.keys()].some(path => path.endsWith("/" + name)))
                throw Error("警用包多了一层目录，请选择未重新打包的原始 police.zip");
            throw Error("警用包缺少 " + name + "，请选择完整的 " + manifest.version + " ZIP");
        }
        if (entry.size !== file.size)
            throw Error(name + " 大小不符，请重新下载 " + manifest.version + " ZIP");
        await entry.validate();
    }
    for (const file of manifest.files) {
        const name = file.path.split("/")[1];
        const entry = entries.get(name);
        const disk = await openPackDisk(root, file, context);
        let reader;
        try {
            postMessage({status:"校验 " + name});
            context.stage = "open ZIP entry";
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
                        if (await disk.read(old, {at:offset}) !== filled ||
                            await digest(old) !== file.blocks[offset / manifest.chunkSize]) {
                            context.stage = "write";
                            if (await disk.write(bytes, {at:offset}) !== filled) throw Error("导入写入失败");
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
async function policeManifest(signal) {
    const request = new AbortController();
    const pause = () => request.abort();
    signal.addEventListener("abort", pause, {once:true});
    const timer = setTimeout(pause, 15000);
    try {
        if (signal.aborted) pause();
        const response = await fetch("./police.json", {signal:request.signal});
        if (!response.ok) throw Error("HTTP " + response.status);
        const manifest = await response.json();
        if (!manifest?.version || !Array.isArray(manifest.files) || !manifest.files.length)
            throw new SyntaxError();
        return manifest;
    } catch (error) {
        if (signal.aborted) throw error;
        const reason = request.signal.aborted ? "加载超时" : error.name === "SyntaxError"
            ? "格式异常" : responseError(error);
        throw Error("警用包清单" + reason + "，请检查网络并重新打开字幕页面后重试。");
    } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", pause);
    }
    function responseError(error) {
        return /^HTTP [0-9]{3}$/.test(error.message) ? "请求失败（" + error.message + "）" : "加载失败";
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
            const manifest = await policeManifest(controller.signal);
            checkPause();
            context.stage = "getDirectory";
            const root = await packDirectory();
            context.stage = "read state";
            const installed = await state("police");
            if (data.remove) {
                context.stage = "remove";
                if (!root && installed?.files.some(file => !file.indexed))
                    throw Error("无法访问警用包目录，请重启浏览器后再卸载");
                for (const name of new Set([...manifest.files, ...(installed?.files || [])].map(f => f.sha256).concat(manifest.version + ".zip")))
                    await removePackFile(root, name);
                await state("police", null);
                await state("ranges-" + manifest.version, []);
                return;
            }
            context.stage = "check files";
            const remaining = await missingBytes(root, manifest, installed);
            if (await lacksStorageSpace(remaining, context))
                throw Error("存储空间不足，请释放空间后重新导入");
            context.stage = "open ZIP";
            const zip = localArchive(data.fileSize, manifest.chunkSize);
            await unpack(root, zip, manifest);
            context.stage = "verify engine";
            const verify = async recovery => {
                const files = await getFiles(manifest);
                await verifyPack(files, ["police"], controller.signal, data.build, recovery);
            };
            try { await verify(); }
            catch (error) {
                if (!error.failedFile || controller.signal.aborted) throw error;
                await verify({file:error.failedFile, position:error.failedPosition});
            }
            await yieldToAudio();
            context.stage = "save state";
            await state("police", manifest);
            context.stage = "cleanup";
            if (installed && installed.version !== manifest.version) {
                const keep = new Set(manifest.files.map(file => file.sha256));
                for (const file of installed.files) {
                    if (!keep.has(file.sha256)) {
                        await removePackFile(root, file.sha256);
                    }
                }
            }
            try { await root?.removeEntry(manifest.version + ".zip"); }
            catch (e) { if (!["NotFoundError", "SecurityError"].includes(e.name)) throw e; }
            await state("ranges-" + manifest.version, []);
        });
        postMessage({done:true});
    } catch (e) {
        const message = e.name === "QuotaExceededError" ? "存储空间不足，请释放空间后重新导入" :
            e.name === "UnknownError" ? "无法读写警用包，请检查浏览器存储权限和可用空间" : String(e);
        postMessage({...packFailure(e, context), error:controller.signal.aborted ? "已暂停" : e.name === "WrongPackError" ? e.message : message});
    } finally { controller = null; }
};
