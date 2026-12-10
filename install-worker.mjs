import { installFile, digest } from "./install.mjs";
import { getFiles, state, libraryIds } from "./storage.mjs";
import { openEngine } from "./engine-client.mjs";

async function install() {
    const response = await fetch("./packs/base/manifest.json", {cache: "no-store"});
    if (!response.ok) throw Error("无法获取基础包清单，请联网重试");
    const manifest = await response.json();
    if (manifest.format !== 1 || !libraryIds.every(id => ["subtitles.sqlite", "fp_index.bin"]
        .every(name => manifest.files.some(f => f.path === id + "/" + name))))
        throw Error("资源包格式不兼容");
    const root = await navigator.storage.getDirectory();
    const total = manifest.files.reduce((sum, f) => sum + f.size, 0);
    let complete = 0;
    const previous = await state("base");
    let remaining = total;
    for (const file of manifest.files) {
        try {
            const local = await (await root.getFileHandle(file.sha256)).getFile();
            remaining -= Math.min(file.size, local.size);
        } catch (e) { if (e.name !== "NotFoundError") throw e; }
    }
    const estimate = await navigator.storage.estimate();
    if (estimate.quota != null && estimate.usage != null && remaining > estimate.quota - estimate.usage)
        throw Error("剩余空间不足，请释放空间后重试");
    const reusable = new Map();
    for (const file of previous?.files || [])
        for (const chunk of file.chunks) reusable.set(chunk.sha256, {file, chunk});
    for (const file of manifest.files) {
        if (!/^[a-f0-9]{64}$/.test(file.sha256)) throw Error("文件标识无效");
        const handle = await root.getFileHandle(file.sha256, {create:true});
        const disk = await handle.createSyncAccessHandle();
        try {
            await installFile(file, {
                read: (b, at) => disk.read(b, {at}), write: (b, at) => disk.write(b, {at}),
                truncate: n => { if (disk.getSize() !== n) disk.truncate(n); }, flush: () => disk.flush()
            }, async part => {
                const old = reusable.get(part.sha256);
                if (old && old.file.sha256 !== file.sha256) {
                    try {
                        const source = await (await root.getFileHandle(old.file.sha256)).getFile();
                        const bytes = await source.slice(old.chunk.offset, old.chunk.offset + part.size).arrayBuffer();
                        if (await digest(bytes) === part.sha256) return bytes;
                    } catch (e) { if (e.name !== "NotFoundError") throw e; }
                }
                const r = await fetch("./packs/base/" + part.sha256);
                if (!r.ok) throw Error("下载中断，请重试");
                return r.arrayBuffer();
            }, size => {
                complete += size;
                postMessage({progress: complete / total});
            });
        } finally { disk.close(); }
    }
    const worker = await openEngine(await getFiles(manifest), 11025, 1, libraryIds);
    worker.terminate();
    if (previous && previous.version !== manifest.version) {
        const retired = await state("previousBase");
        if (retired) await state("retiredBase", retired);
        await state("previousBase", previous);
    }
    await state("base", manifest);
}
self.onmessage = async () => {
    try {
        await navigator.locks.request("install-base", {ifAvailable:true}, async lock => {
            if (!lock) throw Error("另一个页面正在安装基础包");
            await install();
        });
        postMessage({done:true});
    } catch (error) {
        postMessage({error:error.name === "QuotaExceededError" ? "存储空间不足，请释放空间后重试" : String(error)});
    }
};
