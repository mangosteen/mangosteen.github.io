export async function fetchRange(url, offset, end, total, signal) {
    const response = await fetch(url, {headers:{Range:`bytes=${offset}-${end}`}, signal});
    if (response.status !== 206 || response.headers.get("Content-Range") !==
        `bytes ${offset}-${end}/${total}`) {
        await response.body?.cancel();
        throw Error("无法分段读取警用包，请下载完整 ZIP 后导入");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== end - offset + 1) throw Error("警用包分段长度错误");
    return bytes;
}
