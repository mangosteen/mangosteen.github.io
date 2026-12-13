import { installFile, digest } from "./install.mjs";
import { getFiles, state, libraryIds } from "./storage.mjs";
import {fetchPatch, restoreRadio} from "./radio-update.mjs";
import { openEngine } from "./engine-client.mjs";

import {archiveChunks, BaseQuotaError, downloadArchive, openBaseArchive} from "./base-archive.mjs";

async function requestManifest(url) {
    try {
        const response = await fetch(url, {
            cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(15000)
        });
        if (response.ok) return {manifest: await response.json(), url: response.url};
    } catch {
        // Network, timeout and unreadable response bodies use the same manual-download path.
    }
    throw new BaseQuotaError();
}

async function install(archive, root) {
    let {manifest, url} = await requestManifest("./base/v2.2.5.2/manifest.json");
    let entries;
    if (archive) {
        try { entries = await openBaseArchive(archive, manifest.files); }
        catch {
            const legacy = await requestManifest("./packs/base/manifest.json");
            entries = await openBaseArchive(archive, legacy.manifest.files);
            manifest = legacy.manifest;
            url = legacy.url;
        }
    }
    if (manifest.format !== 1 || !libraryIds.every(id => ["subtitles.sqlite", "fp_index.bin"]
        .every(name => manifest.files.some(f => f.path === id + "/" + name))))
        throw Error("资源包格式不兼容");
    // The unversioned manifest is also the existing mirror availability switch.
    if (!archive && self.location.hostname === "mangosteen.github.io") {
        await requestManifest("https://ioctl.top/base/manifest.json");
        const mirror = await requestManifest("https://ioctl.top/base/v2.2.5.2/manifest.json");
        if (mirror.manifest.version !== manifest.version || mirror.manifest.format !== manifest.format)
            throw Error("镜像基础包版本不匹配，请下载 GitHub 完整基础包后导入。");
        url = mirror.url;
    }
    let chunkBase = url;
    if (manifest.manifestUrl && !archive) {
        const {manifest: remote, url: mirrorUrl} = await requestManifest(manifest.manifestUrl);
        if (remote.version !== manifest.version || remote.format !== manifest.format)
            throw Error("镜像基础包版本不匹配，请导入本地基础包");
        chunkBase = mirrorUrl;
    }
    let patchEntries, repairEntries;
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
        let chunks, restored;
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
                if (!archive && file.path.startsWith("radio/") && previous && manifest.radioUrl) {
                    if (manifest.patch?.version === previous.version && !repairEntries) {
                        postMessage({status:"正在应用电台增量补丁…"});
                        restored ??= await restoreRadio(root, previous, file,
                            () => patchEntries ||= fetchPatch(manifest.patch, url));
                        if (restored) return restored.subarray(part.offset, part.offset + part.size);
                    }
                    if (!repairEntries) {
                        postMessage({status:"正在下载电台修复包…"});
                        const temp = await root.getFileHandle("radio-repair.zip", {create:true});
                        const blob = await downloadArchive(new URL(manifest.radioUrl, url), temp, () => {});
                        repairEntries = await openBaseArchive(blob,
                            manifest.files.filter(item => item.path.startsWith("radio/")));
                    }
                    chunks ||= archiveChunks(repairEntries.get(file.path), file);
                } else if (archive || manifest.archiveUrl) {
                    if (!entries) {
                        postMessage({status:"正在下载基础包 ZIP…"});
                        const handle = await root.getFileHandle("base-download.zip", {create:true});
                        let lastMiB = -1;
                        const zip = await downloadArchive(new URL(manifest.archiveUrl, url), handle, (received, total) => {
                            const mib = Math.floor(received / 1048576);
                            if (mib === lastMiB) return;
                            lastMiB = mib;
                            const amount = total ? Math.floor(received / total * 100) + "%" : mib + " MiB";
                            postMessage({status:"正在下载基础包 ZIP：" + amount});
                        });
                        entries = await openBaseArchive(zip, manifest.files);
                    }
                    chunks ||= archiveChunks(entries.get(file.path), file);
                }
                if (chunks) {
                    for (;;) {
                        const {value, done} = await chunks.next();
                        if (done) throw Error("基础包 ZIP 缺少分块");
                        if (value.offset === part.offset) return value.bytes;
                    }
                }
                const r = await fetch(new URL(part.sha256, chunkBase));
                if (!r.ok) throw Error("下载中断，请重试");
                return r.arrayBuffer();
            }, size => {
                complete += size;
                postMessage({progress: complete / total});
            });
        } finally { disk.close(); await chunks?.return(); }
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
self.onmessage = async ({data}) => {
    try {
        await navigator.locks.request("install-base", {ifAvailable:true}, async lock => {
            if (!lock) throw Error("另一个页面正在安装基础包");
            const root = await navigator.storage.getDirectory();
            try { await install(data?.file, root); }
            finally {
                for (const name of ["base-download.zip", "radio-repair.zip"]) try { await root.removeEntry(name); }
                catch (e) { if (e.name !== "NotFoundError") throw e; }
            }
        });
        postMessage({done:true});
    } catch (error) {
        postMessage({quotaExhausted:error instanceof BaseQuotaError, error:error.name === "QuotaExceededError" ? "存储空间不足，请释放空间后重试" : error.message});
    }
};
