let database;
function openDatabase() {
    return database ||= new Promise((resolve, reject) => {
        const req = indexedDB.open("gamesub-install", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("state");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
export async function state(key, value) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction("state", value === undefined ? "readonly" : "readwrite");
        const store = tx.objectStore("state");
        const req = value === undefined ? store.get(key) : store.put(value, key);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
    });
}

export const libraryIds = ["radio", "music", "npc"];

export async function getFiles(manifest) {
    const root = await navigator.storage.getDirectory();
    const files = {};
    for (const entry of manifest.files) {
        const handle = await root.getFileHandle(entry.sha256);
        const file = await handle.getFile();
        if (file.size !== entry.size) throw Error("本地基础包不完整，请修复");
        files[entry.path] = file;
    }
    return files;
}

export async function lacksStorageSpace(requiredBytes, context) {
    const storage = navigator.storage;
    if (typeof storage.estimate !== "function") return false;
    const estimate = await storage.estimate().catch(() => null);
    if (estimate?.quota == null || estimate.usage == null) return false;
    const available = estimate.quota - estimate.usage;
    if (context) {
        const gib = available / 2 ** 30;
        context.space = gib < 1 ? "<1GiB" : gib < 4 ? "1-4GiB" : ">=4GiB";
    }
    return requiredBytes > available;
}

export function packFailure(error, context) {
    const stage = error.download || context.stage;
    const detail = "[" + stage + " free=" + (context.space || "unknown") + "] " +
        (error.message || error.name);
    return {name:error.name, detail, stack:error.stack};
}
