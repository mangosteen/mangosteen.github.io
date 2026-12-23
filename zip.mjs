// The release uses ordinary single-disk ZIP entries (all offsets below 4 GiB).
async function view(blob, start, length) {
    return new DataView(await blob.slice(start, start + length).arrayBuffer());
}
export function rawDecoder() {
    try { return new DecompressionStream("deflate-raw"); }
    catch {
        const error = Error("浏览器不支持 ZIP 解压，请升级系统或更换浏览器后导入");
        error.stopDownload = true;
        throw error;
    }
}

export async function zipEntries(blob) {
    if (blob.size < 22) throw Error("ZIP 为空或不完整，请先将完整的原始 ZIP 保存到本机");
    const tailOffset = Math.max(0, blob.size - 65557);
    const tail = await view(blob, tailOffset, 65557);
    if (tail.byteLength !== blob.size - tailOffset)
        throw Error("ZIP 尾部读取不完整，请先保存到本机再重新选择");
    let pos = tail.byteLength - 22;
    for (; pos >= 0; pos--) {
        if (tail.getUint32(pos,true) === 0x06054b50 &&
            pos + 22 + tail.getUint16(pos + 20,true) === tail.byteLength) break;
    }
    if (pos < 0) throw Error("ZIP 缺少中央目录，请确认下载完整并选择原始 ZIP 文件");
    const count = tail.getUint16(pos + 10,true);
    if (tail.getUint32(pos + 4,true) || tail.getUint16(pos + 8,true) !== count)
        throw Error("不支持分卷 ZIP");
    const start = tail.getUint32(pos + 16,true);
    const size = tail.getUint32(pos + 12,true);
    if (size > 1024 * 1024 || start + size > tailOffset + pos) throw Error("ZIP 目录无效");
    const dir = await view(blob, start, size);
    const entries = new Map();
    for (let i = 0; i < size;) {
        if (i + 46 > size || dir.getUint32(i,true) !== 0x02014b50) throw Error("ZIP 目录损坏");
        const method = dir.getUint16(i + 10,true);
        const packed = dir.getUint32(i + 20,true), length = dir.getUint32(i + 24,true);
        const nameSize = dir.getUint16(i + 28,true);
        const next = i + 46 + nameSize + dir.getUint16(i + 30,true) + dir.getUint16(i + 32,true);
        if (next > size || !nameSize) throw Error("ZIP 目录长度无效");
        const nameBytes = new Uint8Array(dir.buffer, i + 46, nameSize);
        const name = new TextDecoder().decode(nameBytes);
        const local = dir.getUint32(i + 42,true);
        if (entries.has(name)) throw Error("ZIP 含重复文件");
        if (local + 30 > start) throw Error("ZIP 文件头位置无效");
        const flags = dir.getUint16(i + 8,true);
        let begin;
        async function validate() {
            if (begin !== undefined) return;
            const header = await view(blob, local, 30 + nameSize);
            if (header.byteLength < 30 + nameSize || header.getUint32(0,true) !== 0x04034b50)
                throw Error("ZIP 文件头签名无效，请重新下载原始 ZIP");
            if (header.getUint16(8,true) !== method || header.getUint16(6,true) !== flags)
                throw Error("ZIP 文件头与目录压缩信息不一致");
            if (flags & 1) throw Error("不支持加密 ZIP");
            if (header.getUint16(26,true) !== nameSize ||
                !new Uint8Array(header.buffer, 30, nameSize).every((byte, j) =>
                    byte === nameBytes[j]))
                throw Error("ZIP 文件头与目录文件名不一致");
            const offset = local + 30 + nameSize + header.getUint16(28,true);
            if (offset + packed > start || (method === 0 && packed !== length))
                throw Error("ZIP 文件长度无效");
            if (method !== 0 && method !== 8) throw Error("ZIP 压缩格式不支持");
            begin = offset;
        }
        entries.set(name, {size:length, validate, async stream() {
            await validate();
            const stream = blob.slice(begin, begin + packed).stream();
            return method === 0 ? stream : stream.pipeThrough(rawDecoder());
        }});
        i = next;
    }
    if (entries.size !== count) throw Error("ZIP 目录条目数量不符");
    return entries;
}
