import { installFile, digest } from "./install.mjs";
import {
    getFiles, state, libraryIds, lacksStorageSpace, packFailure, packDirectory,
    packFile, missingBytes, openPackDisk
} from "./storage.mjs?api=2";
import {fetchPatch, restoreRadio} from "./radio-update.mjs?api=4";
import { verifyPack } from "./engine-client.mjs?api=4";

import {archiveChunks, requestBase, downloadArchive, openBaseArchive} from "./base-archive.mjs?api=4";

function requestManifest(url) {
    const label = url.startsWith("./") ? "站点基础包清单" : "镜像基础包清单";
    return requestBase(url, label, "json");
}

async function install(archive, root, build) {
    context.stage = "manifest";
    let {manifest, url} = await requestManifest("./base/v2.2.5.2/manifest.json");
    let entries;
    if (archive) {
        context.stage = "open ZIP";
        entries = await openBaseArchive(archive, manifest.files, async () => {
            const legacy = await requestManifest("./packs/base/manifest.json");
            manifest = legacy.manifest;
            url = legacy.url;
            return manifest.files;
        });
    }
    if (manifest.format !== 1 || !libraryIds.every(id => ["subtitles.sqlite", "fp_index.bin"]
        .every(name => manifest.files.some(f => f.path === id + "/" + name))))
        throw Error("资源包格式不兼容");
    // Retry verification of complete local files even when the mirror is down.
    let chunkBase;
    async function prepareDownload() {
        context.stage = "manifest";
        postMessage({status:"正在连接下载源并核对基础包版本…"});
        // The unversioned manifest is also the existing mirror availability switch.
        if (self.location.hostname === "mangosteen.github.io") {
            await requestManifest("https://ioctl.top/base/manifest.json");
            const mirror = await requestManifest("https://ioctl.top/base/v2.2.5.2/manifest.json");
            if (mirror.manifest.version !== manifest.version || mirror.manifest.format !== manifest.format)
                throw Error("镜像基础包版本不匹配，请下载 GitHub 完整基础包后导入。");
            url = mirror.url;
        }
        chunkBase = url;
        if (manifest.manifestUrl) {
            const {manifest: remote, url: mirrorUrl} = await requestManifest(manifest.manifestUrl);
            if (remote.version !== manifest.version || remote.format !== manifest.format)
                throw Error("镜像基础包版本不匹配，请导入本地基础包");
            chunkBase = mirrorUrl;
        }
        context.stage = "load chunk";
    }
    let patchEntries, repairEntries;
    const total = manifest.files.reduce((sum, f) => sum + f.size, 0);
    let complete = 0;
    context.stage = "read state";
    const previous = await state("base");
    context.stage = "check files";
    const remaining = await missingBytes(root, manifest, previous);
    if (await lacksStorageSpace(remaining, context))
        throw Error("剩余空间不足，请释放空间后重试");
    const reusable = new Map();
    for (const file of previous?.files || [])
        for (const chunk of file.chunks) reusable.set(chunk.sha256, {file, chunk});
    for (const file of manifest.files) {
        if (!/^[a-f0-9]{64}$/.test(file.sha256)) throw Error("文件标识无效");
        const disk = await openPackDisk(root, file, context);
        const downloadRoot = file.indexed ? null : root;
        let chunks, restored;
        try {
            await installFile(file, {
                read(b, at) { context.stage = "read"; return disk.read(b, {at}); },
                write(b, at) { context.stage = "write"; return disk.write(b, {at}); },
                async truncate(n) {
                    context.stage = "getSize";
                    if (await disk.getSize() !== n) {
                        context.stage = "truncate";
                        await disk.truncate(n);
                    }
                },
                flush() { context.stage = "flush"; return disk.flush(); }
            }, async part => {
                context.stage = "load chunk";
                const old = reusable.get(part.sha256);
                if (old && old.file.sha256 !== file.sha256) {
                    try {
                        const source = await packFile(root, old.file);
                        const bytes = await source.slice(old.chunk.offset, old.chunk.offset + part.size).arrayBuffer();
                        if (await digest(bytes) === part.sha256) return bytes;
                    } catch (e) { if (!["NotFoundError", "SecurityError"].includes(e.name)) throw e; }
                }
                if (!archive && !chunkBase) await prepareDownload();
                if (!archive && file.path.startsWith("radio/") && previous && manifest.radioUrl) {
                    if (manifest.patch?.version === previous.version && !repairEntries) {
                        postMessage({status:"正在应用电台增量补丁…"});
                        restored ??= await restoreRadio(root, previous, file,
                            () => patchEntries ||= fetchPatch(manifest.patch, url));
                        if (restored) return restored.subarray(part.offset, part.offset + part.size);
                    }
                    if (!repairEntries) {
                        postMessage({status:"正在下载电台修复包…"});
                        const repairUrl = new URL(manifest.radioUrl, url);
                        const blob = await downloadArchive(repairUrl, downloadRoot, "radio-repair.zip");
                        repairEntries = await openBaseArchive(blob,
                            manifest.files.filter(item => item.path.startsWith("radio/")));
                    }
                    chunks ||= archiveChunks(repairEntries.get(file.path), file);
                } else if (archive || manifest.archiveUrl) {
                    if (!entries) {
                        postMessage({status:"正在下载基础包 ZIP…"});
                        let lastMiB = -1;
                        const archiveUrl = new URL(manifest.archiveUrl, url);
                        const reportProgress = (received, total, retry) => {
                            if (retry) {
                                lastMiB = -1;
                                postMessage({status:"下载中断，正在从 " + Math.floor(received / total * 100)
                                    + "% 续传（第 " + retry + " 次）…"});
                                return;
                            }
                            const mib = Math.floor(received / 1048576);
                            if (mib === lastMiB) return;
                            lastMiB = mib;
                            const amount = total ? Math.floor(received / total * 100) + "%" : mib + " MiB";
                            postMessage({status:"正在下载基础包 ZIP：" + amount});
                        };
                        const zip = await downloadArchive(archiveUrl, downloadRoot,
                            "base-download.zip", reportProgress, manifest.archiveChecks);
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
                return requestBase(new URL(part.sha256, chunkBase), "基础包分块", "chunk");
            }, size => {
                complete += size;
                postMessage({progress: complete / total});
            });
        } finally {
            try { await disk.close(); }
            catch (error) { context.stage = "close"; throw error; }
            await chunks?.return();
        }
    }
    context.stage = "verify engine";
    postMessage({status:"正在验证识别引擎…"});
    // Reopen snapshots once, using the same recovery window as live recognition.
    async function verify(recovery) {
        const files = await getFiles(manifest);
        await verifyPack(files, libraryIds, undefined, build, recovery);
    }
    try { await verify(); }
    catch (error) {
        if (!error.failedFile) throw error;
        await verify({file:error.failedFile, position:error.failedPosition});
    }
    context.stage = "save state";
    if (previous && previous.version !== manifest.version) {
        const retired = await state("previousBase");
        if (retired) await state("retiredBase", retired);
        await state("previousBase", previous);
    }
    await state("base", manifest);
}
const context = {stage:"lock"};
self.onmessage = async ({data}) => {
    try {
        const installed = await navigator.locks.request("install-base", {ifAvailable:true}, async lock => {
            if (!lock) return false;
            context.stage = "getDirectory";
            const root = await packDirectory();
            try { await install(data?.file, root, data?.build); context.stage = "cleanup"; }
            finally {
                for (const name of ["base-download.zip", "radio-repair.zip"]) try { await root?.removeEntry(name); }
                catch (e) { if (!["NotFoundError", "SecurityError"].includes(e.name)) throw e; }
            }
            return true;
        });
        postMessage(installed ? {done:true} : {busy:true});
    } catch (error) {
        let message = error.message;
        if (error.name === "QuotaExceededError") message = "存储空间不足，请释放空间后重试";
        if (error.name === "UnknownError") message = "无法读写基础包，请检查浏览器存储权限和可用空间";
        if (context.stage === "verify engine" && !data.file && error.name !== "EngineVersionError")
            message += "。请联网后重试安装，已校验的分块可复用。";
        postMessage({...packFailure(error, context), stopDownload:error.stopDownload, error:message});
    }
};
