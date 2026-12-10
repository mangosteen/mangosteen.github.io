export async function digest(bytes) {
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function installFile(file, disk, fetchChunk, progress = () => {}) {
    let offset = 0;
    for (const part of file.chunks) {
        if (part.offset !== offset || part.size <= 0 || !Number.isSafeInteger(part.size))
            throw Error("基础包分块清单无效");
        const buffer = new Uint8Array(part.size);
        const length = await disk.read(buffer, offset);
        if (length !== buffer.length || await digest(buffer) !== part.sha256) {
            const bytes = new Uint8Array(await fetchChunk(part));
            if (bytes.byteLength !== part.size || await digest(bytes) !== part.sha256)
                throw Error("资源校验失败，请重试");
            if (await disk.write(bytes, offset) !== bytes.length) throw Error("存储写入不完整");
            await disk.flush();
        }
        offset += part.size;
        progress(part.size);
    }
    if (offset !== file.size) throw Error("文件长度与清单不符");
    await disk.truncate(offset);
    await disk.flush();
}
