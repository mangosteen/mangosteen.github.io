import { Inflate } from "./pako-inflate.mjs";

// The release uses ordinary single-disk ZIP entries (all offsets below 4 GiB).
async function view(blob, start, length) {
    return new DataView(await blob.slice(start, start + length).arrayBuffer());
}
function decompress(stream, length) {
    let decoder;
    try { decoder = new DecompressionStream("deflate-raw"); }
    catch { /* Older WebKit lacks raw Deflate streams. */ }
    if (decoder) return stream.pipeThrough(decoder);

    const reader = stream.getReader();
    const inflate = new Inflate({raw:true});
    let pending = new Uint8Array();
    let remaining = length;
    return new ReadableStream({
        start(controller) {
            inflate.onData = bytes => {
                remaining -= bytes.length;
                if (remaining < 0) throw Error("ZIP 展开长度超出目录声明");
                controller.enqueue(bytes);
            };
        },
        async pull(controller) {
            try {
                // The inflater can consume several inputs before emitting its first chunk.
                const before = remaining;
                while (remaining === before) {
                    if (!pending.length) {
                        const {done, value} = await reader.read();
                        if (done) {
                            if (!inflate.ended || remaining) throw Error("ZIP 压缩数据不完整");
                            controller.close();
                            return;
                        }
                        pending = value;
                    }
                    // Limit synchronous expansion per pull, including highly compressed entries.
                    const input = pending.subarray(0, 4096);
                    pending = pending.subarray(input.length);
                    if (!inflate.push(input) || inflate.strm.avail_in)
                        throw Error("ZIP 压缩数据无效");
                }
            } catch (error) {
                await reader.cancel().catch(() => {});
                throw error;
            }
        },
        cancel:reason => reader.cancel(reason)
    });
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
    if (pos < 0) {
        const error = Error("ZIP 缺少中央目录，请确认下载完整并选择原始 ZIP 文件");
        error.name = "ZipDirectoryError";
        error.readDetail = " size=" + (blob.size < 65557 ? "small" : blob.size < 1048576 ? "medium" : "large");
        throw error;
    }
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
            return method === 0 ? stream : decompress(stream, length);
        }});
        i = next;
    }
    if (entries.size !== count) throw Error("ZIP 目录条目数量不符");
    return entries;
}
