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

export class TileCache {
  constructor(options = {}) {
    this.maxBytes = options.maxBytes || 50 * 1024 * 1024; // ค่าตั้งต้น 50 MB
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

    // จัดคิวให้ทำงานทีละคำขอ (Serialized Lock) ป้องกัน race condition เมื่อมี tile โหลดพร้อมกัน
    const runPut = async () => {
      const storage = await this._getStorage();
      const key = this._makeKey(url, offset, length);

      try {
        await this._ensureQuota(storage, itemSize);
        await storage.set(key, data, metadata);
      } catch (err) {
        if (err.name === 'QuotaExceededError' || /quota/i.test(err.message)) {
          await this._pruneLRU(storage, 0.3);
          try {
            await storage.set(key, data, metadata);
          } catch {}
        } else {
          throw err;
        }
      }
    };

    this._writeLock = this._writeLock.then(runPut, runPut);
    return this._writeLock;
  }

  async _ensureQuota(storage, requiredBytes) {
    let currentBytes = await storage.getTotalBytes();
    if (currentBytes + requiredBytes <= this.maxBytes) {
      return;
    }

    const metaList = await storage.getAllMetadata();
    metaList.sort((a, b) => a.lastUsed - b.lastUsed);

    for (const item of metaList) {
      if (currentBytes + requiredBytes <= this.maxBytes) {
        break;
      }
      await storage.delete(item.key);
      currentBytes -= item.size;
      this.evictions++;
    }
  }

  async _pruneLRU(storage, fraction = 0.3) {
    const metaList = await storage.getAllMetadata();
    metaList.sort((a, b) => a.lastUsed - b.lastUsed);
    const countToDelete = Math.max(1, Math.floor(metaList.length * fraction));
    for (let i = 0; i < countToDelete && i < metaList.length; i++) {
      await storage.delete(metaList[i].key);
      this.evictions++;
    }
  }

  async invalidateUrl(url) {
    const runInvalidate = async () => {
      const storage = await this._getStorage();
      const keys = await storage.getAllKeys();
      const prefix = `${url}#`;
      for (const k of keys) {
        if (k.startsWith(prefix)) {
          await storage.delete(k);
        }
      }
    };
    this._writeLock = this._writeLock.then(runInvalidate, runInvalidate);
    return this._writeLock;
  }

  async clear() {
    const runClear = async () => {
      const storage = await this._getStorage();
      await storage.clear();
      this.hits = 0;
      this.misses = 0;
      this.evictions = 0;
    };
    this._writeLock = this._writeLock.then(runClear, runClear);
    return this._writeLock;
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
    this.currentEtag = options.etag || undefined;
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

    const expectedEtag = etag || this.currentEtag;

    // 1. ตรวจสอบในแคช
    const cached = await this.cache.get(this.url, offset, length);
    if (cached) {
      // ตรวจสอบความสอดคล้องของ ETag/Revision
      if (!expectedEtag || !cached.etag || cached.etag === expectedEtag) {
        return {
          data: cached.data,
          etag: cached.etag,
          cacheControl: cached.cacheControl,
        };
      }
      // ถ้า ETag ไม่ตรงกับที่คาดหวัง ให้ถือว่าแคชเก่าไม่ตรงรุ่น
    }

    if (signal && signal.aborted) {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }

    // 2. ดึงจากเครือข่ายหรือแหล่งข้อมูลหลัก
    let rangeResponse;
    if (this.rawSource) {
      rangeResponse = await this.rawSource.getBytes(offset, length, signal, expectedEtag);
    } else {
      const headers = new Headers();
      headers.set('Range', `bytes=${offset}-${offset + length - 1}`);
      if (expectedEtag) {
        headers.set('If-Match', expectedEtag);
      }

      const res = await fetch(this.url, {
        headers,
        signal,
      });

      if (res.status !== 200 && res.status !== 206) {
        throw new Error(`คำขอดึงช่วงไบต์ล้มเหลว (status: ${res.status})`);
      }

      const buf = await res.arrayBuffer();
      rangeResponse = {
        data: buf,
        etag: res.headers.get('ETag') || undefined,
        cacheControl: res.headers.get('Cache-Control') || undefined,
      };
    }

    // 3. ตรวจสอบว่ามี ETag ใหม่หรือไม่
    if (rangeResponse && rangeResponse.etag) {
      if (this.currentEtag && this.currentEtag !== rangeResponse.etag) {
        // ETag ของ archive เปลี่ยน -> ลบแคชช่วงไบต์เดิมของ URL นี้ที่อาจไม่ตรงรุ่น
        this.cache.invalidateUrl(this.url).catch(() => {});
      }
      this.currentEtag = rangeResponse.etag;
    }

    // 4. บันทึกลงแคช
    if (rangeResponse && rangeResponse.data) {
      this.cache.put(this.url, offset, length, rangeResponse.data, {
        etag: rangeResponse.etag,
        cacheControl: rangeResponse.cacheControl,
      }).catch(() => {});
    }

    return rangeResponse;
  }
}
