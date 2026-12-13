import {zipEntries} from "./zip.mjs";

export class BaseQuotaError extends Error {
    constructor() {
        super("基础包下载服务器可能已耗尽本月流量，或暂时无法访问。请从下方 GitHub 链接下载新版完整基础包，再选择“导入本地基础包 ZIP”。");
    }
}

export async function downloadArchive(url, handle, onProgress) {
    const response = await fetch(url, {cache:"no-store", credentials:"omit"});
    if (response.status === 404) throw new BaseQuotaError();
    if (!response.ok) throw Error("基础包 ZIP 下载失败，请重试或导入本地文件");
    const reader = response.body.getReader();
    const disk = await handle.createSyncAccessHandle();
    const total = Number(response.headers.get("Content-Length"));
    let offset = 0;
    try {
        disk.truncate(0);
        for (;;) {
            const {value, done} = await reader.read();
            if (done) break;
            if (disk.write(value, {at:offset}) !== value.length) throw Error("基础包下载写入失败");
            offset += value.length;
            onProgress(offset, total);
        }
        disk.flush();
    } finally { disk.close(); await reader.cancel(); }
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
    } finally { await reader.cancel(); }
}
