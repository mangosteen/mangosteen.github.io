import {rawDecoder, zipEntries} from "./zip.mjs";

export async function requestBase(url, label, format) {
    for (let attempt = 0; ; attempt++) {
        let response;
        try {
            response = await fetch(url, {
                cache:"no-store", credentials:"omit",
                signal:format === "json" ? AbortSignal.timeout?.(15000) : undefined
            });
            if (response.ok) {
                if (format === "json") return {manifest:await response.json(), url:response.url};
                if (format === "chunk") return await response.arrayBuffer();
                return response;
            }
        } catch (error) {
            if (error.name === "SyntaxError") throw Error(label + "格式错误，请稍后重试");
            if (attempt) {
                const reason = error.name === "TimeoutError" ? "请求超时" :
                    response ? "读取中断" : "网络请求失败";
                throw Error(label + reason + "，请检查网络后重试");
            }
        }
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

export async function downloadArchive(url, root, name, onProgress) {
    try {
        return await receiveArchive(url, root, name, onProgress);
    } catch (error) {
        if (!error.restart) throw error;
        return receiveArchive(url, root, name, onProgress, true);
    }
}

async function receiveArchive(url, root, name, onProgress, retried = false) {
    let stage = "临时文件", offset = 0, total = 0;
    try {
        stage = "请求";
        const response = await requestBase(url, "基础包 ZIP", "stream");
        stage = "响应";
        if (!response.body) throw Error("基础包 ZIP 响应为空，请稍后重试");
        total = Number(response.headers.get("Content-Length"));
        let reader = response.body.getReader();
        const tag = response.headers.get("ETag");
        // Check the first local header before downloading a large Deflate archive.
        const prefix = new Uint8Array(10);
        function checkCompression(bytes) {
            prefix.set(bytes.subarray(0, prefix.length - offset), offset);
            if (offset + bytes.length < prefix.length) return;
            const header = new DataView(prefix.buffer);
            if (header.getUint32(0,true) === 0x04034b50 && header.getUint16(8,true) === 8)
                rawDecoder();
        }
        async function read() {
            for (;;) {
                const chunk = await reader.read().catch(() => null);
                if (chunk && !chunk.done) {
                    if (offset < prefix.length) {
                        try { checkCompression(chunk.value); }
                        catch (error) {
                            await reader.cancel().catch(() => {});
                            throw error;
                        }
                    }
                    return chunk;
                }
                if (chunk && (!total || offset === total || response.headers.has("Content-Encoding")))
                    return chunk;
                const interrupted = Error("基础包 ZIP 传输中断，请重试或导入完整基础包 ZIP");
                // Without usable Range metadata, limit wasted downloads to 4 MiB.
                interrupted.restart = !retried && offset <= 4 * 1024 * 1024;
                if (retried || !Number.isSafeInteger(total) || offset >= total ||
                    !/^"[^"]*"$/.test(tag) || response.headers.has("Content-Encoding"))
                    throw interrupted;
                retried = true;
                await reader.cancel().catch(() => {});
                // Never append a full response or bytes from a different release.
                const next = await fetch(url, {
                    cache:"no-store", credentials:"omit", headers:{Range:"bytes=" + offset + "-"}
                }).catch(() => null);
                if (!next || next.status >= 500 || next.status === 408) {
                    await next?.body?.cancel().catch(() => {});
                    throw interrupted;
                }
                interrupted.restart = false;
                if (next.status !== 206 || !next.body || next.headers.get("ETag") !== tag ||
                    next.headers.has("Content-Encoding") ||
                    next.headers.get("Content-Range") !== "bytes " + offset + "-" + (total - 1) + "/" + total) {
                    await next?.body?.cancel().catch(() => {});
                    throw interrupted;
                }
                reader = next.body.getReader();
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
            try { return await new Response(stream).blob(); }
            catch (error) {
                if (error.stopDownload || error.restart !== undefined) throw error;
                throw Error("基础包 ZIP 传输中断，请重试或导入完整基础包 ZIP");
            }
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
        return await handle.getFile();
    } catch (error) {
        const type = name === "radio-repair.zip" ? "电台修复包" : "完整基础包";
        error.download = [type, stage, progressBucket(offset, total)].join(" ");
        throw error;
    }
}

export async function openBaseArchive(blob, files) {
    const entries = await zipEntries(blob);
    for (const file of files) {
        if (entries.get(file.path)?.size !== file.size)
            throw Error("基础包 ZIP 版本或文件不匹配：" + file.path);
    }
    return entries;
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
