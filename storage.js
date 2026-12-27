// Isolated IndexedDB module (database NDS_Emulator_DB, version 2)
const DB_NAME = 'NDS_Emulator_DB';
const DB_VERSION = 2;

// Create roms, saves (for .sav), and states (for exact Save States) object stores
export function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains('roms')) {
                db.createObjectStore('roms');
            }
            if (!db.objectStoreNames.contains('saves')) {
                db.createObjectStore('saves');
            }
            if (!db.objectStoreNames.contains('states')) {
                db.createObjectStore('states');
            }
        };

        request.onsuccess = (event) => resolve(event.target.result);
        request.onerror = (event) => reject(event.target.error);
    });
}

// Compress and decompress memory snapshots using native browser GZIP
async function compressData(uint8Array) {
    if (typeof CompressionStream === 'undefined') return uint8Array;
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    writer.write(uint8Array);
    writer.close();
    const buffer = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buffer);
}

async function decompressData(uint8Array) {
    if (typeof DecompressionStream === 'undefined') return uint8Array;
    // Check GZIP magic bytes (0x1f, 0x8b)
    if (uint8Array.length < 2 || uint8Array[0] !== 0x1f || uint8Array[1] !== 0x8b) {
        return uint8Array;
    }
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(uint8Array);
    writer.close();
    const buffer = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buffer);
}

// ==========================================
// Multi-ROM Library (keyed by romName, backward-compatible with 'lastGame')
// ==========================================

export async function saveRomToCache(name, arrayBuffer) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['roms'], 'readwrite');
        const store = tx.objectStore('roms');
        store.put({ name, data: arrayBuffer, lastPlayed: Date.now() }, name);
        // Clean up legacy single-ROM key if it exists to avoid duplicates
        store.delete('lastGame');
        tx.oncomplete = () => resolve();
        tx.onerror = (e) => reject(e.target.error);
    });
}

export async function touchRomLastPlayed(name) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['roms'], 'readwrite');
        const store = tx.objectStore('roms');
        const req = store.get(name);
        req.onsuccess = (e) => {
            const entry = e.target.result;
            if (entry && entry.data) {
                entry.lastPlayed = Date.now();
                store.put(entry, name);
            }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = (e) => reject(e.target.error);
    });
}

export async function listCachedRoms() {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['roms'], 'readonly');
        const store = tx.objectStore('roms');
        const items = [];
        const seen = new Set();
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = (e) => {
            const cursor = e.target.result;
            if (!cursor) {
                items.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
                resolve(items);
                return;
            }
            const val = cursor.value;
            if (val && val.name && val.data && !seen.has(val.name)) {
                seen.add(val.name);
                items.push({
                    name: val.name,
                    lastPlayed: val.lastPlayed || 0
                });
            }
            cursor.continue();
        };
        cursorReq.onerror = (e) => reject(e.target.error);
    });
}

export async function getRomByName(name) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['roms'], 'readonly');
        const store = tx.objectStore('roms');
        const req = store.get(name);
        req.onsuccess = (e) => {
            if (e.target.result) {
                resolve(e.target.result);
                return;
            }
            // Fallback to legacy 'lastGame' key
            const legacyReq = store.get('lastGame');
            legacyReq.onsuccess = (ev) => {
                const legacy = ev.target.result;
                resolve(legacy && legacy.name === name ? legacy : null);
            };
            legacyReq.onerror = (ev) => reject(ev.target.error);
        };
        req.onerror = (e) => reject(e.target.error);
    });
}

export async function getCachedRom() {
    const roms = await listCachedRoms();
    if (!roms.length) return null;
    return await getRomByName(roms[0].name);
}

// Save and load in-game progress (SRAM / .sav)
export async function saveSram(romName, uint8Array) {
    const db = await initDB();
    // Copy the buffer so we do not hold a reference to live HEAPU8
    const copy = new Uint8Array(uint8Array);
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['saves'], 'readwrite');
        const store = tx.objectStore('saves');
        const request = store.put(copy, romName);
        request.onsuccess = () => resolve();
        request.onerror = (e) => reject(e.target.error);
    });
}

export async function loadSram(romName) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['saves'], 'readonly');
        const store = tx.objectStore('saves');
        const request = store.get(romName);
        request.onsuccess = (e) => resolve(e.target.result);
        request.onerror = (e) => reject(e.target.error);
    });
}

// ==========================================
// Multi-Slot Save States (slots 1..3 + 'auto', backward-compatible with legacy key)
// ==========================================

export const STATE_SLOTS = [1, 2, 3];

function getStateKey(romName, slot) {
    if (slot === 'auto') return `${romName}::auto`;
    return `${romName}::slot-${slot}`;
}

function extractRawState(record) {
    if (!record) return null;
    if (record instanceof Uint8Array) return record;
    if (record.data instanceof Uint8Array) return record.data;
    if (record.data) return new Uint8Array(record.data);
    return null;
}

export async function saveQuickState(romName, rawStateUint8Array, slot = 1) {
    const compressed = await compressData(rawStateUint8Array);
    const db = await initDB();
    const record = { timestamp: Date.now(), data: compressed };
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['states'], 'readwrite');
        const store = tx.objectStore('states');
        const request = store.put(record, getStateKey(romName, slot));
        request.onsuccess = () => resolve(record.timestamp);
        request.onerror = (e) => reject(e.target.error);
    });
}

export async function loadQuickState(romName, slot = 1) {
    const db = await initDB();
    const record = await new Promise((resolve, reject) => {
        const tx = db.transaction(['states'], 'readonly');
        const store = tx.objectStore('states');
        const request = store.get(getStateKey(romName, slot));
        request.onsuccess = (e) => {
            if (e.target.result) {
                resolve(e.target.result);
                return;
            }
            // Legacy fallback when requesting slot 1
            if (slot === 1) {
                const legacyReq = store.get(romName);
                legacyReq.onsuccess = (ev) => resolve(ev.target.result || null);
                legacyReq.onerror = (ev) => reject(ev.target.error);
            } else {
                resolve(null);
            }
        };
        request.onerror = (e) => reject(e.target.error);
    });
    const compressed = extractRawState(record);
    if (!compressed) return null;
    return await decompressData(compressed);
}

export async function listQuickStateSlots(romName) {
    const db = await initDB();
    const slotIds = [...STATE_SLOTS, 'auto'];
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['states'], 'readonly');
        const store = tx.objectStore('states');
        const results = {};
        let legacyExists = false;

        slotIds.forEach((slot) => {
            const req = store.get(getStateKey(romName, slot));
            req.onsuccess = (e) => {
                const rec = e.target.result;
                results[slot] = rec
                    ? { slot, hasData: true, timestamp: rec.timestamp || 0 }
                    : { slot, hasData: false, timestamp: 0 };
            };
        });

        const legacyReq = store.get(romName);
        legacyReq.onsuccess = (e) => {
            legacyExists = !!e.target.result;
        };

        tx.oncomplete = () => {
            if (legacyExists && !results[1]?.hasData) {
                results[1] = { slot: 1, hasData: true, timestamp: 0 };
            }
            resolve(slotIds.map((slot) => results[slot] || { slot, hasData: false, timestamp: 0 }));
        };
        tx.onerror = (e) => reject(e.target.error);
    });
}

export async function loadLatestQuickState(romName) {
    const slots = await listQuickStateSlots(romName);
    const available = slots.filter((s) => s.hasData);
    if (!available.length) return null;
    available.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    return await loadQuickState(romName, available[0].slot);
}

export async function deleteQuickState(romName, slot = null) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['states'], 'readwrite');
        const store = tx.objectStore('states');
        if (slot === null) {
            [...STATE_SLOTS, 'auto'].forEach((s) => store.delete(getStateKey(romName, s)));
            store.delete(romName);
        } else {
            store.delete(getStateKey(romName, slot));
            if (slot === 1) store.delete(romName);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = (e) => reject(e.target.error);
    });
}

// Generate Blob and download <romName>.sav to the device
export async function exportSaveFile(romName) {
    try {
        const uint8Array = await loadSram(romName);
        if (!uint8Array || uint8Array.byteLength === 0) {
            return {
                ok: false,
                message: 'In-game save (.sav) not found — save inside the game first.'
            };
        }
        const cleanName = romName.replace(/\.nds$/i, '');
        const filename = `${cleanName}.sav`;
        const blob = new Blob([uint8Array], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        return { ok: true, filename };
    } catch (error) {
        console.error('Export failed:', error);
        return { ok: false, message: 'Failed to export .sav file.' };
    }
}

// Read .sav via FileReader and save to IndexedDB
export function importSaveFile(romName, file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const arrayBuffer = e.target.result;
                const uint8Array = new Uint8Array(arrayBuffer);
                await saveSram(romName, uint8Array);
                resolve(uint8Array);
            } catch (err) {
                reject(err);
            }
        };
        reader.onerror = (e) => reject(e.target.error);
        reader.readAsArrayBuffer(file);
    });
}