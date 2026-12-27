let database;
function openDatabase() {
    if (database) return database;
    const pending = new Promise((resolve, reject) => {
        const req = indexedDB.open("gamesub-install", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("state");
        req.onsuccess = () => {
            const db = req.result;
            db.onclose = invalidate;
            db.onversionchange = () => { invalidate(); db.close(); };
            resolve(db);
        };
        req.onerror = () => reject(req.error);
    });
    function invalidate() {
        if (database === pending) database = undefined;
    }
    database = pending;
    pending.catch(invalidate);
    return pending;
}
export function state(key, value) {
    return transaction(value !== undefined, store =>
        value === undefined ? store.get(key) : store.put(value, key));
}

async function transaction(write, operation) {
    const mode = write ? "readwrite" : "readonly";
    let tx;
    for (let attempt = 0; ; attempt++) {
        const pending = openDatabase();
        try {
            const db = await pending;
            tx = db.transaction("state", mode);
            break;
        } catch (error) {
            // Never replay a submitted write.
            if (!["InvalidStateError", "UnknownError"].includes(error.name)) throw error;
            if (database === pending) {
                database = undefined;
                pending.then(db => db.close(), () => {});
            }
            if (attempt) throw error;
        }
    }
    return new Promise((resolve, reject) => {
        const store = tx.objectStore("state");
        const req = operation(store);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
    });
}

export const libraryIds = ["radio", "music", "npc"];

// Array keys keep fallback blocks separate from the existing string state keys.
// A manifest records the backend only after all blocks and the engine are verified.
function blocks(name) {
    return IDBKeyRange.bound([name, 0], [name, Infinity]);
}

export async function packDirectory() {
    if (!navigator.storage?.getDirectory) return null;
    try { return await navigator.storage.getDirectory(); }
    catch (error) {
        if (!["UnknownError", "NotSupportedError", "SecurityError"].includes(error.name)) throw error;
        return null;
    }
}

export async function packFile(root, file) {
    if (file.indexed) {
        const parts = await transaction(false,
            store => store.getAll(blocks(file.sha256)));
        return new Blob(parts);
    }
    if (!root) throw new DOMException("本地文件目录不可用", "NotFoundError");
    return (await root.getFileHandle(file.sha256)).getFile();
}

export async function removePackFile(root, name) {
    await transaction(true, store => store.delete(blocks(name)));
    if (root) {
        try { await root.removeEntry(name); }
        catch (error) { if (error.name !== "NotFoundError") throw error; }
    }
}

// Include blocks from interrupted imports when estimating the remaining quota.
export async function missingBytes(root, manifest, installed) {
    let remaining = 0;
    for (const file of manifest.files) {
        const previous = installed?.files.find(old => old.sha256 === file.sha256);
        if (previous?.indexed || (!previous && await transaction(false,
            store => store.count(blocks(file.sha256))))) file.indexed = true;
        let existing = 0;
        try { existing = (await packFile(root, file)).size; }
        catch (error) {
            if (!file.indexed && error.name === "SecurityError") file.indexed = true;
            else if (error.name !== "NotFoundError" && error.name !== "UnknownError") throw error;
        }
        remaining += Math.max(0, file.size - existing);
    }
    return remaining;
}

export async function openPackDisk(root, file, context) {
    if (root && !file.indexed && !context.fallback) {
        try {
            context.stage = "getFileHandle";
            const handle = await root.getFileHandle(file.sha256, {create:true});
            context.stage = "createSyncAccessHandle";
            if (handle.createSyncAccessHandle) return await handle.createSyncAccessHandle();
        } catch (error) {
            if (!["UnknownError", "NotSupportedError", "SecurityError"].includes(error.name)) throw error;
        }
        context.fallback = true;
    }
    file.indexed = true;
    // Both installers always read and replace whole, digest-checked manifest blocks.
    // Assemble Blobs in numeric offset order without allocating a full-file buffer.
    const name = file.sha256;
    // getAll materializes binary blocks together. Never do that for a large police file.
    const allowBinary = file.size <= 80 * 1024 * 1024;
    return {
        async read(buffer, {at}) {
            context.stage = "IndexedDB read";
            const part = await state([name, at]);
            if (!part || (part.size ?? part.byteLength) !== buffer.length) return 0;
            let bytes = part;
            if (part instanceof Blob) {
                context.stage = "IndexedDB blob read";
                try { bytes = await part.arrayBuffer(); }
                catch (error) {
                    // An evicted Blob can still have a valid IDB record and size.
                    // Returning zero makes the installer replace only this verified block.
                    if (!["NotFoundError", "NotReadableError"].includes(error.name)) throw error;
                    if (allowBinary) context.binaryBlocks = true;
                    return 0;
                }
            }
            buffer.set(new Uint8Array(bytes));
            return buffer.length;
        },
        async write(buffer, {at}) {
            context.stage = "IndexedDB write";
            // Some browsers cannot prepare Blob data for IDB. Use an exact copy of this
            // block after the failed transaction, keeping existing Blob blocks readable.
            if (!allowBinary || !context.binaryBlocks) {
                try {
                    await state([name, at], new Blob([buffer]));
                    return buffer.length;
                } catch (error) {
                    if (!allowBinary || error.name !== "UnknownError") throw error;
                    context.binaryBlocks = true;
                }
            }
            context.stage = "IndexedDB binary write";
            await state([name, at], buffer.slice().buffer);
            return buffer.length;
        },
        getSize() { return file.size; },
        flush() {},
        close() {}
    };
}

export async function getFiles(manifest) {
    const root = manifest.files.every(file => file.indexed) ? null : await packDirectory();
    const files = {};
    for (const entry of manifest.files) {
        const file = await packFile(root, entry);
        if (file.size !== entry.size) throw Error("本地基础包不完整，请修复");
        files[entry.path] = file;
    }
    return files;
}

export async function lacksStorageSpace(requiredBytes, context) {
    const storage = navigator.storage;
    if (typeof storage?.estimate !== "function") return false;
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
        (error.message || error.name) + (error.readDetail || "") + (error.timing || "");
    return {name:error.name, detail, stack:error.stack};
}
