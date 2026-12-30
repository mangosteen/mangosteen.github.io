import {zipEntries} from "./zip.mjs?api=2";
import {digest} from "./install.mjs";

export async function requestBase(url, label, format) {
    for (let attempt = 0; ; attempt++) {
        let response, timer;
        const controller = new AbortController();
        const started = performance.now();
        timer = setTimeout(() => controller.abort(), format === "json" ? 15000 : 60000);
        try {
            response = await fetch(url, {
                cache:"no-store", credentials:"omit",
                signal:controller.signal
            });
            if (response.ok) {
                if (format === "json") return {manifest:await response.json(), url:response.url};
                if (format === "chunk") return await response.arrayBuffer();
                return response;
            }
        } catch (error) {
            if (error.name === "SyntaxError") throw Error(label + "格式错误，请稍后重试");
            if (attempt) {
                const reason = controller.signal.aborted || error.name === "TimeoutError" ? "请求超时" :
                    response ? "读取中断" : "网络请求失败";
                const failure = Error(label + reason + "，请检查网络后重试或导入完整基础包 ZIP");
                failure.readDetail = " attempts=2 ms=" + Math.round(performance.now() - started)
                    + " body=" + !!response;
                throw failure;
            }
        } finally { clearTimeout(timer); }
        if (response && !response.ok) {
            await response.body?.cancel().catch(() => {});
            const code = response.status;
            if (attempt || (code !== 408 && code < 500)) {
                const error = Error(label + "请求失败（HTTP " + code + "），请稍后重试或导入完整基础包 ZIP");
                error.stopDownload = code === 404 || code === 410;
                throw error;
            }
        }
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
}

function progressBucket(offset, total) {
    if (!offset) return "0%";
    if (!Number.isSafeInteger(total) || total < offset) return "未知";
    if (offset === total) return "100%";
    const start = Math.floor(offset / total * 4) * 25;
    return start + "-" + (start + 25) + "%";
}

export async function downloadArchive(url, root, name, onProgress, checks) {
    try {
        return await receiveArchive(url, root, name, onProgress, checks);
    } catch (error) {
        if (!error.restart) throw error;
        return receiveArchive(url, root, name, onProgress, checks, true);
    }
}

async function receiveArchive(url, root, name, onProgress, checks, retried = false) {
    let stage = "临时文件", offset = 0, total = 0;
    try {
        stage = "请求";
        const response = await requestBase(url, "基础包 ZIP", "stream");
        stage = "响应";
        if (!response.body) throw Error("基础包 ZIP 响应为空，请稍后重试");
        total = Number(response.headers.get("Content-Length"));
        let reader = response.body.getReader();
        const tag = response.headers.get("ETag");
        const encoded = response.headers.has("Content-Encoding");
        // The mirror may not expose ETag or Content-Range to cross-origin scripts.
        // Only the site's pinned archive hashes can substitute for hidden headers.
        const pinned = checks?.size === total && Number.isSafeInteger(checks.chunkSize) &&
            checks.chunkSize > 0 && checks.hashes?.length === Math.ceil(total / checks.chunkSize);
        const canResume = Number.isSafeInteger(total) && total > 0 && !encoded &&
            (/^"[^"]*"$/.test(tag) || (tag === null && pinned));
        let verifyResume = false;
        async function verified(blob) {
            if (!verifyResume) return blob;
            stage = "校验续传";
            if (blob.size !== total) throw interrupted("续传长度不符");
            for (let i = 0; i < checks.hashes.length; i++) {
                const start = i * checks.chunkSize;
                const bytes = await blob.slice(start, start + checks.chunkSize).arrayBuffer();
                if (await digest(bytes) !== checks.hashes[i]) throw interrupted("续传校验失败");
            }
            return blob;
        }
        let attempts = 0, lastResponse = "none", interruption = "none";
        function interrupted(reason, allowRestart = false) {
            const error = Error("基础包 ZIP 传输中断（" + reason + "），请重试或导入完整基础包 ZIP");
            error.readDetail = " attempts=" + attempts + " last=" + lastResponse
                + " cause=" + interruption + " resumable=" + canResume;
            error.restart = allowRestart && !retried && offset <= 4 * 1024 * 1024;
            return error;
        }
        let lastAttemptOffset = 0, stalls = 0;
        async function resume() {
            reader.cancel().catch(() => {});
            // Allow a longer transfer to recover again only after meaningful progress.
            if (offset - lastAttemptOffset >= 4 * 1024 * 1024) stalls = 0;
            lastAttemptOffset = offset;
            while (attempts < 6 && stalls < 3) {
                attempts++;
                onProgress?.(offset, total, attempts);
                const delay = 1000 * 2 ** stalls++;
                await new Promise(resolve => setTimeout(resolve, delay));
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), 30000);
                const next = await fetch(url, {
                    cache:"no-store", credentials:"omit", headers:{Range:"bytes=" + offset + "-"},
                    signal:controller.signal
                }).catch(() => null).finally(() => clearTimeout(timer));
                lastResponse = next ? next.status : controller.signal.aborted ? "timeout" : "network";
                if (!next || next.status >= 500 || next.status === 408) {
                    await next?.body?.cancel().catch(() => {});
                    continue;
                }
                // Never append a full response or bytes from a different release.
                const range = next.headers.get("Content-Range");
                const hidden = tag === null || range === null;
                const expected = "bytes " + offset + "-" + (total - 1) + "/" + total;
                if (next.status !== 206 || !next.body || next.headers.get("ETag") !== tag ||
                    next.headers.has("Content-Encoding") || (range !== null && range !== expected) ||
                    (hidden && (!pinned || Number(next.headers.get("Content-Length")) !== total - offset))) {
                    await next.body?.cancel().catch(() => {});
                    throw interrupted("续传响应不匹配");
                }
                if (hidden) verifyResume = true;
                reader = next.body.getReader();
                return;
            }
            throw interrupted("已下载 " + Math.floor(offset / total * 100) +
                "%，续传失败，请切换稳定网络", true);
        }
        async function read() {
            for (;;) {
                let timer;
                const chunk = await Promise.race([reader.read().catch(() => null),
                    new Promise(resolve => {
                        timer = setTimeout(() => resolve("timeout"), 60000);
                    })]).finally(() => clearTimeout(timer));
                if (chunk === "timeout") {
                    interruption = "timeout";
                    if (!canResume || offset >= total || retried) {
                        reader.cancel().catch(() => {});
                        throw interrupted("读取超时", true);
                    }
                    await resume();
                    continue;
                }
                if (chunk && !chunk.done) {
                    if (!encoded && total > 0 && offset + chunk.value.length > total) {
                        await reader.cancel().catch(() => {});
                        throw interrupted("响应长度超出预期");
                    }
                    return chunk;
                }
                if (chunk && (!total || offset === total || encoded)) return chunk;
                interruption = chunk ? "short" : "read";
                if (!canResume || offset >= total || retried)
                    throw interrupted(chunk ? "响应提前结束" : "读取中断", true);
                await resume();
            }
        }
        let handle, disk;
        try {
            handle = await root?.getFileHandle(name, {create:true});
            stage = "打开写入";
            disk = await handle?.createSyncAccessHandle?.();
        } catch (error) {
            if (!["UnknownError", "NotSupportedError", "SecurityError"].includes(error.name)) {
                await reader.cancel().catch(() => {});
                throw error;
            }
        }
        if (!disk) {
            stage = "读取";
            const stream = new ReadableStream({
                async pull(controller) {
                    const {value, done} = await read();
                    if (done) return controller.close();
                    controller.enqueue(value);
                    offset += value.length;
                    onProgress?.(offset, total);
                },
                cancel:reason => reader.cancel(reason)
            });
            let blob;
            try { blob = await new Response(stream).blob(); }
            catch (error) {
                if (error.stopDownload || error.restart !== undefined) throw error;
                throw Error("基础包 ZIP 传输中断，请重试或导入完整基础包 ZIP");
            }
            return await verified(blob);
        }
        try {
            await disk.truncate(0);
            for (;;) {
                stage = "读取";
                const {value, done} = await read();
                if (done) break;
                stage = "写入";
                if (disk.write(value, {at:offset}) !== value.length) throw Error("基础包下载写入失败");
                offset += value.length;
                onProgress?.(offset, total);
            }
            stage = "刷盘";
            await disk.flush();
            stage = "关闭";
        } finally {
            await disk?.close();
            await reader.cancel().catch(() => {});
        }
        stage = "获取文件";
        return await verified(await handle.getFile());
    } catch (error) {
        const type = name === "radio-repair.zip" ? "电台修复包" : "完整基础包";
        error.download = [type, stage, progressBucket(offset, total)].join(" ");
        throw error;
    }
}

function checkBaseEntries(entries, files) {
    for (const file of files) {
        if (!entries.has(file.path)) {
            if (entries.has("dct.entries.bin"))
                throw Object.assign(Error("这是警用包，请在警用电台区域导入。基础包请选择完整的 base.zip"),
                    {name:"WrongPackError"});
            if ([...entries.keys()].some(key => key.endsWith("/" + file.path)))
                throw Error("基础包 ZIP 多了一层目录，请选择未经解压或重新打包的原始 ZIP");
            throw Error("基础包 ZIP 缺少 " + file.path + "，请选择完整的 base.zip");
        }
        if (entries.get(file.path).size !== file.size)
            throw Error("基础包文件大小与支持的版本不符，请重新下载完整基础包 ZIP");
    }
    return entries;
}

export async function openBaseArchive(blob, files, loadLegacy) {
    const entries = await zipEntries(blob);
    // Only a size difference can distinguish the two supported manifests.
    if (loadLegacy && files.every(file => entries.has(file.path)) &&
        files.some(file => entries.get(file.path).size !== file.size))
        files = await loadLegacy();
    return checkBaseEntries(entries, files);
}

// installFile requests only missing chunks, in increasing offset order.
export async function* archiveChunks(entry, file) {
    const reader = (await entry.stream()).getReader();
    let pending = new Uint8Array();
    try {
        for (const part of file.chunks) {
            const bytes = new Uint8Array(part.size);
            let filled = 0;
            while (filled < bytes.length) {
                if (!pending.length) {
                    const {value, done} = await reader.read();
                    if (done) throw Error("基础包 ZIP 文件不完整：" + file.path);
                    pending = value;
                }
                const count = Math.min(pending.length, bytes.length - filled);
                bytes.set(pending.subarray(0, count), filled);
                pending = pending.subarray(count);
                filled += count;
            }
            if (part.offset + part.size === file.size && (pending.length || !(await reader.read()).done))
                throw Error("基础包 ZIP 展开长度异常：" + file.path);
            yield {offset:part.offset, bytes};
        }
    } finally { await reader.cancel().catch(() => {}); }
}
