/**
 * pollen-cache: ระบบแคชข้อมูลไทล์และช่วงไบต์ (Range Request) สำหรับ PMTiles
 * รองรับ:
 * - กำหนดเพดานขนาดแคช (maxBytes quota ceiling)
 * - การลบรายการเก่าออกเมื่อพื้นที่เต็มตามลำดับการใช้งาน (LRU eviction)
 * - การจัดคิวเขียนและล้างแคชแบบเรียงลำดับ (Serialized Mutation Queue) ป้องกัน race condition
 * - รองรับการยกเลิกคำขอผ่าน AbortSignal
 * - ตรวจสอบ ETag/Revision ความถูกต้องของ archive
 * - บันทึกและดึงขนาดรวม (Total Bytes) แบบ O(1) โดยแยก metadata ออกจากก้อนข้อมูลขนาดใหญ่
 * - ตรวจจับและ fallback อัตโนมัติเมื่อเบราว์เซอร์ไม่อนุญาตให้เปิด IndexedDB
 * - จัดการข้อผิดพลาดกรณีพื้นที่ไม่พอ (QuotaExceededError handling)
 */

export class MemoryStorageAdapter {
  constructor(options = {}) {
    this.metaStore = new Map(); // key -> { key, size, lastUsed, etag, cacheControl }
    this.dataStore = new Map(); // key -> ArrayBuffer
    this.totalBytes = 0;
    this.simulateQuotaError = options.simulateQuotaError || false;
  }

  async get(key) {
    const meta = this.metaStore.get(key);
    if (!meta) return null;
    meta.lastUsed = Date.now();
    const data = this.dataStore.get(key);
    if (!data) return null;
    return {
      data: data.slice(0),
      etag: meta.etag,
      cacheControl: meta.cacheControl,
    };
  }

  async set(key, data, metadata = {}) {
    if (this.simulateQuotaError) {
      const err = new Error('The quota has been exceeded.');
      err.name = 'QuotaExceededError';
      throw err;
    }
    const existingMeta = this.metaStore.get(key);
    if (existingMeta) {
      this.totalBytes -= existingMeta.size;
    }
    const size = data.byteLength || data.length || 0;
    this.metaStore.set(key, {
      key,
      size,
      lastUsed: Date.now(),
      etag: metadata.etag,
      cacheControl: metadata.cacheControl,
    });
    this.dataStore.set(key, data.slice(0));
    this.totalBytes += size;
  }

  async delete(key) {
    const meta = this.metaStore.get(key);
    if (meta) {
      this.totalBytes -= meta.size;
      this.metaStore.delete(key);
      this.dataStore.delete(key);
    }
  }

  async clear() {
    this.metaStore.clear();
    this.dataStore.clear();
    this.totalBytes = 0;
  }

  async getAllKeys() {
    return Array.from(this.metaStore.keys());
  }

  async getMetadata(key) {
    return this.metaStore.get(key) || null;
  }

  async getAllMetadata() {
    return Array.from(this.metaStore.values());
  }

  async getTotalBytes() {
    return this.totalBytes;
  }
}

export class IndexedDBStorageAdapter {
  constructor(dbName = 'pollen_tile_cache', storeName = 'tiles') {
    this.dbName = dbName;
    this.storeName = storeName;
    this._dbPromise = null;
    this._totalBytes = 0;
    this._initialized = false;
  }

  async _getDB() {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB ไม่พร้อมใช้งานในสภาพแวดล้อมนี้'));
        return;
      }
      try {
        const req = indexedDB.open(this.dbName, 3);
        let blockedTimeout = null;

        req.onblocked = () => {
          // หากมี connection อื่นค้างอยู่ ให้ตั้ง timeout ป้องกันการค้างที่ startup
          if (!blockedTimeout) {
            blockedTimeout = setTimeout(() => {
              reject(new Error('IndexedDB upgrade blocked by another connection'));
            }, 3000);
          }
        };

        req.onupgradeneeded = (e) => {
          const db = req.result;
          if (!db.objectStoreNames.contains('meta')) {
            const metaStore = db.createObjectStore('meta', { keyPath: 'key' });
            metaStore.createIndex('lastUsed', 'lastUsed', { unique: false });
          }
          if (!db.objectStoreNames.contains('data')) {
            db.createObjectStore('data', { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains('summary')) {
            db.createObjectStore('summary', { keyPath: 'id' });
          }
          // ล้าง store เก่าถ้ามีเวอร์ชัน 1
          if (db.objectStoreNames.contains('tiles')) {
            db.deleteObjectStore('tiles');
          }
        };

        req.onsuccess = async () => {
          if (blockedTimeout) clearTimeout(blockedTimeout);
          const db = req.result;

          // ปิด connection เมื่อมี instance/tab อื่นเริ่ม upgrade เพื่อไม่ให้บล็อก
          db.onversionchange = () => {
            try {
              db.close();
            } catch {}
            this._dbPromise = null;
          };

          // ซิงค์ totalBytes จาก summary store หรือคำนวณจาก meta store
          try {
            await new Promise((res, rej) => {
              const tx = db.transaction(['meta', 'summary'], 'readwrite');
              const summaryStore = tx.objectStore('summary');
              const metaStore = tx.objectStore('meta');

              let foundTotal = null;
              let calculatedSum = null;

              const summaryReq = summaryStore.get('totalBytes');
              summaryReq.onsuccess = () => {
                if (summaryReq.result && typeof summaryReq.result.value === 'number') {
                  foundTotal = summaryReq.result.value;
                } else {
                  let sum = 0;
                  const cursorReq = metaStore.openCursor();
                  cursorReq.onsuccess = (ev) => {
                    const cursor = ev.target.result;
                    if (cursor) {
                      sum += cursor.value.size || 0;
                      cursor.continue();
                    } else {
                      calculatedSum = sum;
                      summaryStore.put({ id: 'totalBytes', value: sum });
                    }
                  };
                  cursorReq.onerror = () => rej(cursorReq.error || new Error('Cursor request failed'));
                }
              };
              summaryReq.onerror = () => rej(summaryReq.error || new Error('Summary request failed'));

              tx.oncomplete = () => {
                if (typeof foundTotal === 'number') {
                  this._totalBytes = foundTotal;
                } else if (typeof calculatedSum === 'number') {
                  this._totalBytes = calculatedSum;
                }
                this._initialized = true;
                res();
              };
              tx.onerror = () => rej(tx.error || new Error('Summary transaction failed'));
              tx.onabort = () => rej(tx.error || new Error('Summary transaction aborted'));
            });
          } catch (err) {
            // หากการคำนวณหรือบันทึก summary ล้มเหลว ปิด db และ reject เพื่อให้ fallback สลับใช้ memory adapter
            try {
              db.close();
            } catch {}
            this._dbPromise = null;
            reject(err || new Error('Summary initialization error'));
            return;
          }
          resolve(db);
        };

        req.onerror = () => {
          if (blockedTimeout) clearTimeout(blockedTimeout);
          reject(req.error || new Error('ไม่สามารถเปิด IndexedDB ได้'));
        };
      } catch (err) {
        reject(err || new Error('IndexedDB initialization failed'));
      }
    });
    return this._dbPromise;
  }

  async get(key) {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['meta', 'data'], 'readwrite');
      const metaStore = tx.objectStore('meta');
      const dataStore = tx.objectStore('data');

      let metaRecord = null;
      let dataRecord = null;

      const metaReq = metaStore.get(key);
      metaReq.onsuccess = () => {
        metaRecord = metaReq.result;
        if (!metaRecord) return;
        metaRecord.lastUsed = Date.now();
        metaStore.put(metaRecord);
      };

      const dataReq = dataStore.get(key);
      dataReq.onsuccess = () => {
        dataRecord = dataReq.result;
      };

      tx.oncomplete = () => {
        if (metaRecord && dataRecord) {
          resolve({
            data: dataRecord.data,
            etag: metaRecord.etag,
            cacheControl: metaRecord.cacheControl,
          });
        } else {
          resolve(null);
        }
      };
      tx.onerror = () => reject(tx.error || new Error('Get transaction error'));
      tx.onabort = () => reject(tx.error || new Error('Get transaction aborted'));
    });
  }

  async set(key, data, metadata = {}) {
    const db = await this._getDB();
    const size = data.byteLength || 0;

    return new Promise((resolve, reject) => {
      const tx = db.transaction(['meta', 'data', 'summary'], 'readwrite');
      const metaStore = tx.objectStore('meta');
      const dataStore = tx.objectStore('data');
      const summaryStore = tx.objectStore('summary');

      const summaryReq = summaryStore.get('totalBytes');
      const oldReq = metaStore.get(key);

      let newTotal = null;
      let readsDone = 0;
      const onReadDone = () => {
        readsDone++;
        if (readsDone === 2) {
          const oldSize = oldReq.result ? (oldReq.result.size || 0) : 0;
          const currentTotal = summaryReq.result ? (summaryReq.result.value || 0) : 0;
          newTotal = Math.max(0, currentTotal - oldSize + size);
          summaryStore.put({ id: 'totalBytes', value: newTotal });
        }
      };

      summaryReq.onsuccess = onReadDone;
      summaryReq.onerror = () => reject(summaryReq.error || new Error('Summary read error'));
      oldReq.onsuccess = onReadDone;
      oldReq.onerror = () => reject(oldReq.error || new Error('Meta read error'));

      metaStore.put({
        key,
        size,
        lastUsed: Date.now(),
        etag: metadata.etag,
        cacheControl: metadata.cacheControl,
      });

      dataStore.put({
        key,
        data,
      });

      tx.oncomplete = () => {
        if (typeof newTotal === 'number') {
          this._totalBytes = newTotal;
        }
        resolve();
      };
      tx.onerror = () => reject(tx.error || new Error('Set transaction error'));
      tx.onabort = () => reject(tx.error || new Error('Set transaction aborted'));
    });
  }

  async delete(key) {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['meta', 'data', 'summary'], 'readwrite');
      const metaStore = tx.objectStore('meta');
      const dataStore = tx.objectStore('data');
      const summaryStore = tx.objectStore('summary');

      const summaryReq = summaryStore.get('totalBytes');
      const oldReq = metaStore.get(key);

      let newTotal = null;
      let readsDone = 0;
      const onReadDone = () => {
        readsDone++;
        if (readsDone === 2) {
          const oldSize = oldReq.result ? (oldReq.result.size || 0) : 0;
          const currentTotal = summaryReq.result ? (summaryReq.result.value || 0) : 0;
          newTotal = Math.max(0, currentTotal - oldSize);
          summaryStore.put({ id: 'totalBytes', value: newTotal });
        }
      };

      summaryReq.onsuccess = onReadDone;
      summaryReq.onerror = () => reject(summaryReq.error || new Error('Summary read error'));
      oldReq.onsuccess = onReadDone;
      oldReq.onerror = () => reject(oldReq.error || new Error('Meta read error'));

      metaStore.delete(key);
      dataStore.delete(key);

      tx.oncomplete = () => {
        if (typeof newTotal === 'number') {
          this._totalBytes = newTotal;
        }
        resolve();
      };
      tx.onerror = () => reject(tx.error || new Error('Delete transaction error'));
      tx.onabort = () => reject(tx.error || new Error('Delete transaction aborted'));
    });
  }

  async clear() {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['meta', 'data', 'summary'], 'readwrite');
      tx.objectStore('meta').clear();
      tx.objectStore('data').clear();
      tx.objectStore('summary').put({ id: 'totalBytes', value: 0 });
      tx.oncomplete = () => {
        this._totalBytes = 0;
        resolve();
      };
      tx.onerror = () => reject(tx.error || new Error('Clear transaction error'));
      tx.onabort = () => reject(tx.error || new Error('Clear transaction aborted'));
    });
  }

  async getAllKeys() {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async getMetadata(key) {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async getAllMetadata() {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async getTotalBytes() {
    const db = await this._getDB();
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('summary', 'readonly');
        const req = tx.objectStore('summary').get('totalBytes');
        req.onsuccess = () => {
          const val = req.result && typeof req.result.value === 'number' ? req.result.value : this._totalBytes;
          this._totalBytes = val;
          resolve(val);
        };
        req.onerror = () => resolve(this._totalBytes);
      } catch {
        resolve(this._totalBytes);
      }
    });
  }
}

export class EtagMismatch extends Error {
  constructor(message) {
    super(message);
    this.name = 'EtagMismatch';
  }
}

const _storageLocks = new WeakMap();
const _dbNameLocks = new Map();

function withStorageLock(storage, fn) {
  const runWithWebLock = () => {
    if (
      storage &&
      storage.dbName &&
      typeof navigator !== 'undefined' &&
      navigator.locks &&
      typeof navigator.locks.request === 'function'
    ) {
      return navigator.locks.request(`pollen-cache:${storage.dbName}`, fn);
    }
    return fn();
  };

  if (storage && storage.dbName) {
    const prev = _dbNameLocks.get(storage.dbName) || Promise.resolve();
    const next = prev.then(runWithWebLock, runWithWebLock);
    _dbNameLocks.set(storage.dbName, next.catch(() => {}));
    return next;
  }

  if (storage) {
    const prev = _storageLocks.get(storage) || Promise.resolve();
    const next = prev.then(fn, fn);
    _storageLocks.set(storage, next.catch(() => {}));
    return next;
  }

  return fn();
}

function normalizeEtag(etag) {
  if (!etag || typeof etag !== 'string') return undefined;
  if (etag.startsWith('W/')) return undefined;
  return etag;
}

export class TileCache {
  constructor(options = {}) {
    this.maxBytes = options.maxBytes || 50 * 1024 * 1024; // ค่าตั้งต้น 50 MiB
    this._requestedStorage = options.storage;
    this.storage = null;
    this._storageInitPromise = null;
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this._writeLock = Promise.resolve();
  }

  async _getStorage() {
    if (this.storage) return this.storage;
    if (this._storageInitPromise) return this._storageInitPromise;

    this._storageInitPromise = (async () => {
      if (this._requestedStorage) {
        this.storage = this._requestedStorage;
        return this.storage;
      }
      if (typeof indexedDB !== 'undefined') {
        try {
          const idbStorage = new IndexedDBStorageAdapter();
          await idbStorage._getDB(); // ทดสอบเปิด DB
          this.storage = idbStorage;
          return this.storage;
        } catch (e) {
          const msg = e && e.message ? e.message : String(e || 'Unknown error');
          console.warn('ไม่สามารถเปิด IndexedDB ได้ — สลับไปใช้ MemoryStorageAdapter แทน:', msg);
        }
      }
      this.storage = new MemoryStorageAdapter();
      return this.storage;
    })();

    return this._storageInitPromise;
  }

  _enqueueMutation(taskFn) {
    const run = async () => {
      const storage = await this._getStorage();
      return withStorageLock(storage, () => taskFn(storage));
    };
    const res = this._writeLock.then(run, run);
    this._writeLock = res.catch(() => {});
    return res;
  }

  _makeKey(url, offset, length) {
    return `${url}#offset=${offset}&length=${length}`;
  }

  async get(url, offset, length) {
    const storage = await this._getStorage();
    const key = this._makeKey(url, offset, length);
    try {
      const result = await storage.get(key);
      if (result) {
        this.hits++;
        return result;
      }
    } catch {}
    this.misses++;
    return null;
  }

  async put(url, offset, length, data, metadata = {}) {
    const itemSize = data.byteLength || 0;
    if (itemSize > this.maxBytes) {
      return;
    }

    // จัดคิวร่วมระดับ storage/DB ป้องกัน quota overrun ทั้งภายในและข้าม instance
    return this._enqueueMutation(async (storage) => {
      const key = this._makeKey(url, offset, length);

      try {
        await this._ensureQuota(storage, itemSize, key);
        await storage.set(key, data, metadata);
      } catch (err) {
        if (err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''))) {
          await this._pruneLRU(storage, 0.3, key);
          try {
            await storage.set(key, data, metadata);
          } catch {}
        } else {
          throw err;
        }
      }
    });
  }

  async _ensureQuota(storage, requiredBytes, targetKey) {
    let currentBytes = await storage.getTotalBytes();
    let existingSize = 0;
    if (targetKey && typeof storage.getMetadata === 'function') {
      const existingMeta = await storage.getMetadata(targetKey);
      if (existingMeta) {
        existingSize = existingMeta.size || 0;
      }
    }

    const netRequired = requiredBytes - existingSize;
    if (currentBytes + netRequired <= this.maxBytes) {
      return;
    }

    const metaList = await storage.getAllMetadata();
    metaList.sort((a, b) => a.lastUsed - b.lastUsed);

    for (const item of metaList) {
      if (currentBytes + netRequired <= this.maxBytes) {
        break;
      }
      if (targetKey && item.key === targetKey) {
        continue;
      }
      await storage.delete(item.key);
      currentBytes -= item.size;
      this.evictions++;
    }
  }

  async _pruneLRU(storage, fraction = 0.3, excludeKey) {
    const metaList = await storage.getAllMetadata();
    const candidates = excludeKey ? metaList.filter((m) => m.key !== excludeKey) : metaList;
    candidates.sort((a, b) => a.lastUsed - b.lastUsed);
    const countToDelete = Math.max(1, Math.floor(candidates.length * fraction));
    for (let i = 0; i < countToDelete && i < candidates.length; i++) {
      await storage.delete(candidates[i].key);
      this.evictions++;
    }
  }

  async invalidateUrl(url) {
    return this._enqueueMutation(async (storage) => {
      const keys = await storage.getAllKeys();
      const prefix = `${url}#`;
      for (const k of keys) {
        if (k.startsWith(prefix)) {
          await storage.delete(k);
        }
      }
    });
  }

  async clear() {
    return this._enqueueMutation(async (storage) => {
      await storage.clear();
      this.hits = 0;
      this.misses = 0;
      this.evictions = 0;
    });
  }

  async getStats() {
    const storage = await this._getStorage();
    const totalBytes = await storage.getTotalBytes();
    const keys = await storage.getAllKeys();
    return {
      totalBytes,
      entryCount: keys.length,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}

export class CachedSource {
  constructor(url, cache, options = {}) {
    this.url = typeof url === 'string' ? url : url.getKey();
    this.rawSource = typeof url === 'string' ? null : url;
    this.cache = cache;
    this.options = options;
    this.currentEtag = normalizeEtag(options.etag);
    this.EtagMismatchClass = options.EtagMismatchClass || EtagMismatch;
    this._mustReload = false;
  }

  getKey() {
    return this.url;
  }

  async getBytes(offset, length, signal, etag) {
    if (signal && signal.aborted) {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }

    const expectedEtag = normalizeEtag(etag) || this.currentEtag;

    // 1. ตรวจสอบในแคช
    const cached = await this.cache.get(this.url, offset, length);
    if (signal && signal.aborted) {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }

    if (cached) {
      const cachedEtag = normalizeEtag(cached.etag);
      // ตรวจสอบความสอดคล้องของ ETag/Revision
      if (!expectedEtag || cachedEtag === expectedEtag) {
        return {
          data: cached.data,
          etag: cached.etag,
          cacheControl: cached.cacheControl,
        };
      }
      // ถ้า ETag ไม่ตรงกับที่คาดหวัง ให้ถือว่าแคชเก่าไม่ตรงรุ่น
    }

    // 2. ดึงจากเครือข่ายหรือแหล่งข้อมูลหลัก
    let rangeResponse;
    if (this.rawSource) {
      rangeResponse = await this.rawSource.getBytes(offset, length, signal, expectedEtag);
      if (signal && signal.aborted) {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      }
      if (rangeResponse && rangeResponse.data && rangeResponse.data.byteLength > length) {
        throw new Error(
          `ขนาดข้อมูลจากแหล่งข้อมูล (${rangeResponse.data.byteLength}) เกินความยาวที่ร้องขอ (${length})`
        );
      }
      const rawEtag = normalizeEtag(rangeResponse?.etag);
      if (expectedEtag && rawEtag && rawEtag !== expectedEtag) {
        await this.cache.invalidateUrl(this.url).catch(() => {});
        this.currentEtag = undefined;
        this._mustReload = true;
        throw new this.EtagMismatchClass(
          `ETag mismatch from rawSource (expected: ${expectedEtag}, got: ${rawEtag})`
        );
      }
    } else {
      const headers = new Headers();
      headers.set('Range', `bytes=${offset}-${offset + length - 1}`);
      if (expectedEtag) {
        headers.set('If-Match', expectedEtag);
      }

      let res = await fetch(this.url, {
        headers,
        signal,
        cache: this._mustReload ? 'reload' : undefined,
      });

      // กรณีไฟล์ขนาดเล็กกว่า 16KB ที่ขอ offset=0 แล้วเซิร์ฟเวอร์ตอบ 416
      if (offset === 0 && res.status === 416) {
        const cr = res.headers.get('Content-Range');
        if (cr && cr.startsWith('bytes */')) {
          const actualTotal = Number(cr.slice(8));
          if (Number.isFinite(actualTotal) && actualTotal > 0 && actualTotal < length) {
            const retryHeaders = new Headers();
            retryHeaders.set('Range', `bytes=0-${actualTotal - 1}`);
            if (expectedEtag) {
              retryHeaders.set('If-Match', expectedEtag);
            }
            res = await fetch(this.url, {
              headers: retryHeaders,
              signal,
              cache: 'reload',
            });
          }
        }
      }

      const newEtag = normalizeEtag(res.headers.get('ETag'));

      // HTTP 412 / 416 หรือ ETag เปลี่ยน -> ล้างแคชเก่าแล้วโยน EtagMismatch ให้ PMTiles โหลด header ใหม่
      if (
        res.status === 412 ||
        res.status === 416 ||
        (expectedEtag && newEtag && newEtag !== expectedEtag)
      ) {
        try {
          await res.body?.cancel();
        } catch {}
        await this.cache.invalidateUrl(this.url).catch(() => {});
        this.currentEtag = undefined;
        this._mustReload = true;
        throw new this.EtagMismatchClass(
          `ETag mismatch (expected: ${expectedEtag || 'none'}, got: ${newEtag || res.status})`
        );
      }

      if (res.status !== 200 && res.status !== 206) {
        try {
          await res.body?.cancel();
        } catch {}
        throw new Error(`คำขอดึงช่วงไบต์ล้มเหลว (status: ${res.status})`);
      }

      // ตรวจสอบขอบเขต HTTP Range / Content-Length ก่อนอ่าน body
      let expectedSliceLength = null;
      if (res.status === 200) {
        if (offset !== 0) {
          try {
            await res.body?.cancel();
          } catch {}
          throw new Error(`เซิร์ฟเวอร์ตอบ HTTP 200 ทั้งไฟล์สำหรับคำขอ offset=${offset}`);
        }
        const clHeader = res.headers.get('Content-Length');
        if (clHeader === null) {
          try {
            await res.body?.cancel();
          } catch {}
          throw new Error('HTTP 200 ต้องระบุ Content-Length เพื่อยืนยันขนาดข้อมูล');
        }
        const cl = Number(clHeader);
        if (!Number.isFinite(cl) || cl < 0 || cl > length) {
          try {
            await res.body?.cancel();
          } catch {}
          throw new Error(`HTTP 200 Content-Length (${clHeader}) เกินความยาวที่ร้องขอ (${length})`);
        }
        expectedSliceLength = cl;
      } else if (res.status === 206) {
        const contentRange = res.headers.get('Content-Range');
        if (!contentRange) {
          try {
            await res.body?.cancel();
          } catch {}
          throw new Error('HTTP 206 ต้องระบุ Content-Range เพื่อยืนยันตำแหน่งช่วงไบต์');
        }
        const match = contentRange.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
        if (!match) {
          try {
            await res.body?.cancel();
          } catch {}
          throw new Error(`รูปแบบ Content-Range ไม่ถูกต้อง: ${contentRange}`);
        }
        const start = Number(match[1]);
        const end = Number(match[2]);
        const total = match[3] === '*' ? null : Number(match[3]);
        const sliceLen = end - start + 1;
        const isAtEof = total !== null && end + 1 === total;
        if (
          start !== offset ||
          end < start ||
          sliceLen > length ||
          (total !== null && end >= total) ||
          (sliceLen < length && !isAtEof)
        ) {
          try {
            await res.body?.cancel();
          } catch {}
          throw new Error(
            `ช่วงไบต์จากเซิร์ฟเวอร์ไม่ตรงหรือมาไม่ครบตามคำขอ (ขอ ${offset}+${length}; ได้ ${contentRange})`
          );
        }
        expectedSliceLength = sliceLen;
      }

      const buf = await res.arrayBuffer();
      if (signal && signal.aborted) {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      }
      if (buf.byteLength > length) {
        throw new Error(`ขนาดข้อมูล (${buf.byteLength}) เกินความยาวที่ร้องขอ (${length})`);
      }
      if (expectedSliceLength !== null && buf.byteLength !== expectedSliceLength) {
        throw new Error(
          `ขนาดข้อมูล (${buf.byteLength}) ไม่ตรงกับขนาดที่ระบุใน header (${expectedSliceLength})`
        );
      }

      rangeResponse = {
        data: buf,
        etag: newEtag,
        cacheControl: res.headers.get('Cache-Control') || undefined,
      };
    }

    // 3. ตรวจสอบและอัปเดต ETag ปัจจุบัน
    const finalEtag = normalizeEtag(rangeResponse?.etag);
    if (finalEtag) {
      if (this.currentEtag && this.currentEtag !== finalEtag) {
        await this.cache.invalidateUrl(this.url).catch(() => {});
      }
      this.currentEtag = finalEtag;
    }
    this._mustReload = false;

    // 4. บันทึกลงแคช (รอให้เสร็จเพื่อให้สถิติ/ออฟไลน์สอดคล้องทันที)
    if (rangeResponse && rangeResponse.data) {
      await this.cache
        .put(this.url, offset, length, rangeResponse.data, {
          etag: finalEtag,
          cacheControl: rangeResponse.cacheControl,
        })
        .catch(() => {});
    }

    return rangeResponse;
  }
}
