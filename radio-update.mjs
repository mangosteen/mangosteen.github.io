import { packFile } from "./storage.mjs?api=2";
import {requestBase} from "./base-archive.mjs?api=2";
import {digest} from "./install.mjs";
import {zipEntries} from "./zip.mjs?api=2";

// Git binary-diff copy instructions address the original, immutable file.
export function applyDelta(source, program, size) {
    if (program[0] === 76 && program.length === size + 1) return program.subarray(1);
    const invalid = () => { throw Error("电台补丁格式错误"); };
    if (program[0] !== 68) invalid();
    let cursor = 1;
    function byte() {
        if (cursor >= program.length) invalid();
        return program[cursor++];
    }
    function length() {
        let count = 0;
        for (let shift = 0; shift <= 28; shift += 7) {
            const value = byte();
            count += (value & 127) * 2 ** shift;
            if (value < 128) return count;
        }
        invalid();
    }
    if (length() !== source.length || length() !== size) invalid();
    const result = new Uint8Array(size);
    let written = 0;
    while (cursor < program.length) {
        const op = byte();
        if (op & 128) {
            let start = 0, count = 0;
            for (let i = 0; i < 4; i++)
                if (op & (1 << i)) start += byte() * 256 ** i;
            for (let i = 0; i < 3; i++)
                if (op & (16 << i)) count += byte() * 256 ** i;
            count ||= 65536;
            if (start + count > source.length || written + count > size) invalid();
            result.set(source.subarray(start, start + count), written);
            written += count;
        } else {
            if (!op || cursor + op > program.length || written + op > size) invalid();
            result.set(program.subarray(cursor, cursor + op), written);
            cursor += op;
            written += op;
        }
    }
    if (written !== size) invalid();
    return result;
}

export async function fetchPatch(patch, url) {
    const bytes = await requestBase(new URL(patch.url, url), "电台补丁", "chunk");
    if (bytes.byteLength !== patch.size || await digest(bytes) !== patch.sha256)
        throw Error("电台补丁校验失败，请重试");
    return zipEntries(new Blob([bytes]));
}

export async function restoreRadio(root, previous, target, getEntries) {
    const old = previous.files.find(file => file.path === target.path);
    if (!old) return null;
    let source;
    try {
        const file = await packFile(root, old);
        if (file.size !== old.size) return null;
        source = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
        if (error.name === "NotFoundError" || error.name === "SecurityError") return null;
        throw error;
    }
    if (await digest(source) !== old.sha256) return null;
    const entry = (await getEntries()).get(target.path);
    if (!entry) throw Error("电台补丁缺少文件");
    const program = new Uint8Array(await new Response(await entry.stream()).arrayBuffer());
    return applyDelta(source, program, target.size);
}
