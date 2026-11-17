/**
 * pollen-cache: ระบบแคชข้อมูลไทล์และช่วงไบต์ (Range Request) สำหรับ PMTiles
 * รองรับ:
 * - กำหนดเพดานขนาดแคช (maxBytes quota ceiling)
 * - การลบรายการเก่าออกเมื่อพื้นที่เต็มตามลำดับการใช้งาน (LRU eviction)
 * - รองรับการยกเลิกคำขอผ่าน AbortSignal
 * - จัดการข้อผิดพลาดกรณีพื้นที่ไม่พอ (QuotaExceededError handling)
 * - รายงานสถิติขนาดแคชและจำนวนรายการ (CacheStats)
 * - การล้างแคช (clearCache)
 */

export class MemoryStorageAdapter {
  constructor(options = {}) {
    this.entries = new Map(); // key -> { data, size, lastUsed, etag, cacheControl }
    this.totalBytes = 0;
    this.simulateQuotaError = options.simulateQuotaError || false;
  }

  async get(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    entry.lastUsed = Date.now();
    return {
      data: entry.data.slice(0),
      etag: entry.etag,
      cacheControl: entry.cacheControl,
    };
  }

  async set(key, data, metadata = {}) {
    if (this.simulateQuotaError) {
      const err = new Error('The quota has been exceeded.');
      err.name = 'QuotaExceededError';
      throw err;
    }
    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.size;
    }
    const size = data.byteLength || data.length || 0;
    this.entries.set(key, {
      data: data.slice(0),
      size,
      lastUsed: Date.now(),
      etag: metadata.etag,
      cacheControl: metadata.cacheControl,
    });
    this.totalBytes += size;
  }

  async delete(key) {
    const entry = this.entries.get(key);
    if (entry) {
      this.totalBytes -= entry.size;
      this.entries.delete(key);
    }
  }

  async clear() {
    this.entries.clear();
    this.totalBytes = 0;
  }

  async getAllKeys() {
    return Array.from(this.entries.keys());
  }

  async getMetadata(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    return {
      key,
      size: entry.size,
      lastUsed: entry.lastUsed,
    };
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
  }

  async _getDB() {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB ไม่พร้อมใช้งานในสภาพแวดล้อมนี้'));
        return;
      }
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = (e) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          const store = db.createObjectStore(this.storeName, { keyPath: 'key' });
          store.createIndex('lastUsed', 'lastUsed', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._dbPromise;
  }

  async get(key) {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const req = store.get(key);
      req.onsuccess = () => {
        const record = req.result;
        if (!record) {
          resolve(null);
          return;
        }
        record.lastUsed = Date.now();
        store.put(record); // อัปเดต timestamp LRU
        resolve({
          data: record.data,
          etag: record.etag,
          cacheControl: record.cacheControl,
        });
      };
      req.onerror = () => reject(req.error);
    });
  }

  async set(key, data, metadata = {}) {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const size = data.byteLength || 0;
      const record = {
        key,
        data,
        size,
        lastUsed: Date.now(),
        etag: metadata.etag,
        cacheControl: metadata.cacheControl,
      };
      const req = store.put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  async delete(key) {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  async clear() {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  async getAllKeys() {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const req = store.getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async getMetadata(key) {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const req = store.get(key);
      req.onsuccess = () => {
        const r = req.result;
        if (!r) resolve(null);
        else resolve({ key: r.key, size: r.size, lastUsed: r.lastUsed });
      };
      req.onerror = () => reject(req.error);
    });
  }

  async getTotalBytes() {
    const db = await this._getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const req = store.openCursor();
      let total = 0;
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          total += cursor.value.size || 0;
          cursor.continue();
        } else {
          resolve(total);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }
}

export class TileCache {
  constructor(options = {}) {
    this.maxBytes = options.maxBytes || 50 * 1024 * 1024; // ค่าตั้งต้น 50 MB
    this.storage = options.storage || (typeof indexedDB !== 'undefined' ? new IndexedDBStorageAdapter() : new MemoryStorageAdapter());
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  _makeKey(url, offset, length) {
    return `${url}#offset=${offset}&length=${length}`;
  }

  async get(url, offset, length) {
    const key = this._makeKey(url, offset, length);
    const result = await this.storage.get(key);
    if (result) {
      this.hits++;
      return result;
    }
    this.misses++;
    return null;
  }

  async put(url, offset, length, data, metadata = {}) {
    const key = this._makeKey(url, offset, length);
    const itemSize = data.byteLength || 0;

    // ถ้าขนาดรายการชิ้นเดียวเกินเพดาน ไม่แคช
    if (itemSize > this.maxBytes) {
      return;
    }

    try {
      await this._ensureQuota(itemSize);
      await this.storage.set(key, data, metadata);
    } catch (err) {
      if (err.name === 'QuotaExceededError' || /quota/i.test(err.message)) {
        // จัดการกรณีโควตาเต็ม: บังคับล้างรายการเก่า 30% แล้วลองใหม่
        await this._pruneLRU(0.3);
        try {
          await this.storage.set(key, data, metadata);
        } catch {
          // หากยังเต็ม ให้ข้ามการบันทึกโดยไม่ทำให้แอปพลิเคชันพัง
        }
      } else {
        throw err;
      }
    }
  }

  async _ensureQuota(requiredBytes) {
    let currentBytes = await this.storage.getTotalBytes();
    if (currentBytes + requiredBytes <= this.maxBytes) {
      return;
    }

    const keys = await this.storage.getAllKeys();
    const metaList = [];
    for (const k of keys) {
      const meta = await this.storage.getMetadata(k);
      if (meta) metaList.push(meta);
    }

    // เรียงตามเวลาใช้งานล่าสุดจากเก่าไปใหม่ (LRU)
    metaList.sort((a, b) => a.lastUsed - b.lastUsed);

    for (const item of metaList) {
      if (currentBytes + requiredBytes <= this.maxBytes) {
        break;
      }
      await this.storage.delete(item.key);
      currentBytes -= item.size;
      this.evictions++;
    }
  }

  async _pruneLRU(fraction = 0.3) {
    const keys = await this.storage.getAllKeys();
    const metaList = [];
    for (const k of keys) {
      const meta = await this.storage.getMetadata(k);
      if (meta) metaList.push(meta);
    }
    metaList.sort((a, b) => a.lastUsed - b.lastUsed);
    const countToDelete = Math.max(1, Math.floor(metaList.length * fraction));
    for (let i = 0; i < countToDelete && i < metaList.length; i++) {
      await this.storage.delete(metaList[i].key);
      this.evictions++;
    }
  }

  async clear() {
    await this.storage.clear();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  async getStats() {
    const totalBytes = await this.storage.getTotalBytes();
    const keys = await this.storage.getAllKeys();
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
  }

  getKey() {
    return this.url;
  }

  async getBytes(offset, length, signal, etag) {
    // 1. ตรวจสอบการยกเลิกก่อนทำงาน
    if (signal && signal.aborted) {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }

    // 2. ค้นหาจากแคชก่อน
    const cached = await this.cache.get(this.url, offset, length);
    if (cached) {
      return {
        data: cached.data,
        etag: cached.etag,
        cacheControl: cached.cacheControl,
      };
    }

    // 3. ถ้าไม่มีในแคช ดึงจากเครือข่ายหรือแหล่งข้อมูลหลัก
    if (signal && signal.aborted) {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }

    let rangeResponse;
    if (this.rawSource) {
      rangeResponse = await this.rawSource.getBytes(offset, length, signal, etag);
    } else {
      const headers = new Headers();
      headers.set('Range', `bytes=${offset}-${offset + length - 1}`);
      if (etag) {
        headers.set('If-Match', etag);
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

    // 4. บันทึกลงแคช (ทำงานเบื้องหลังโดยไม่ขัดขวางการส่งข้อมูลกลับ)
    if (rangeResponse && rangeResponse.data) {
      this.cache.put(this.url, offset, length, rangeResponse.data, {
        etag: rangeResponse.etag,
        cacheControl: rangeResponse.cacheControl,
      }).catch(() => {});
    }

    return rangeResponse;
  }
}
