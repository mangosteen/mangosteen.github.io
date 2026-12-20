// The release uses ordinary single-disk ZIP entries (all offsets below 4 GiB).
async function view(blob, start, length) {
    return new DataView(await blob.slice(start, start + length).arrayBuffer());
}
export async function zipEntries(blob) {
    const tailOffset = Math.max(0, blob.size - 65557);
    const tail = await view(blob, tailOffset, 65557);
    let pos = tail.byteLength - 22;
    for (; pos >= 0; pos--) {
        if (tail.getUint32(pos,true) === 0x06054b50 &&
            pos + 22 + tail.getUint16(pos + 20,true) === tail.byteLength) break;
    }
    if (pos < 0) throw Error("ZIP 缺少中央目录，请确认下载完整并选择原始 ZIP 文件");
    const start = tail.getUint32(pos + 16,true);
    const size = tail.getUint32(pos + 12,true);
    if (size > 1024 * 1024 || start + size > tailOffset + pos) throw Error("ZIP 目录无效");
    const dir = await view(blob, start, size);
    const entries = new Map();
    for (let i = 0; i < size;) {
        if (dir.getUint32(i,true) !== 0x02014b50) throw Error("ZIP 目录损坏");
        const method = dir.getUint16(i + 10,true);
        const packed = dir.getUint32(i + 20,true), length = dir.getUint32(i + 24,true);
        const nameSize = dir.getUint16(i + 28,true);
        const name = new TextDecoder().decode(new Uint8Array(dir.buffer, i + 46, nameSize));
        const local = dir.getUint32(i + 42,true);
        if (entries.has(name)) throw Error("ZIP 含重复文件");
        entries.set(name, {size:length, async stream() {
            const header = await view(blob, local, 30);
            if (header.getUint32(0,true) !== 0x04034b50 || header.getUint16(8,true) !== method)
                throw Error("ZIP 文件头损坏");
            const begin = local + 30 + header.getUint16(26,true) + header.getUint16(28,true);
            if (begin + packed > start) throw Error("ZIP 文件长度无效");
            const stream = blob.slice(begin, begin + packed).stream();
            if (method === 0) return stream;
            if (method === 8) {
                let decoder;
                try { decoder = new DecompressionStream("deflate-raw"); }
                catch {
                    const error = Error("浏览器不支持 ZIP 解压，请升级系统或更换浏览器后导入");
                    error.stopDownload = true;
                    throw error;
                }
                return stream.pipeThrough(decoder);
            }
            throw Error("ZIP 压缩格式不支持");
        }});
        i += 46 + nameSize + dir.getUint16(i + 30,true) + dir.getUint16(i + 32,true);
    }
    return entries;
}
