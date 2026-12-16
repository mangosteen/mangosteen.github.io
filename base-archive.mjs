import {zipEntries} from "./zip.mjs";

export async function requestBase(url, label, format) {
    for (let attempt = 0; ; attempt++) {
        let response;
        try {
            response = await fetch(url, {
                cache:"no-store", credentials:"omit",
                signal:format === "json" ? AbortSignal.timeout(15000) : undefined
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

export async function downloadArchive(url, handle, onProgress) {
    const response = await requestBase(url, "基础包 ZIP", "stream");
    if (!response.body) throw Error("基础包 ZIP 响应为空，请稍后重试");
    const reader = response.body.getReader();
    let disk;
    const total = Number(response.headers.get("Content-Length"));
    let offset = 0;
    try {
        disk = await handle.createSyncAccessHandle();
        disk.truncate(0);
        for (;;) {
            const {value, done} = await reader.read().catch(() => {
                throw Error("基础包 ZIP 传输中断，请重试或导入完整基础包 ZIP");
            });
            if (done) break;
            if (disk.write(value, {at:offset}) !== value.length) throw Error("基础包下载写入失败");
            offset += value.length;
            onProgress(offset, total);
        }
        disk.flush();
    } finally {
        disk?.close();
        await reader.cancel().catch(() => {});
    }
    return handle.getFile();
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
