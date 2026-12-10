export async function fetchRange(url, offset, end, total, signal) {
    const response = await fetch(url, {headers:{Range:`bytes=${offset}-${end}`}, signal});
    if (response.status !== 206 || response.headers.get("Content-Range") !==
        `bytes ${offset}-${end}/${total}`) {
        await response.body?.cancel();
        throw Error("无法跨站分段读取，请从 GitHub Releases 下载 ZIP 并导入");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== end - offset + 1) throw Error("警用包分段长度错误");
    return bytes;
}
