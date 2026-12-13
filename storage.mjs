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

export async function lacksStorageSpace(requiredBytes) {
    const storage = navigator.storage;
    if (typeof storage.estimate !== "function") return false;
    const estimate = await storage.estimate().catch(() => null);
    return estimate?.quota != null && estimate.usage != null &&
        requiredBytes > estimate.quota - estimate.usage;
}
