import assert from 'node:assert';
import { TileCache, MemoryStorageAdapter, CachedSource, EtagMismatch } from './index.mjs';

async function runTests() {
  console.log('--- เริ่มการทดสอบ pollen-cache ---');

  // 1. ทดสอบ Cache Hit และ Miss พื้นฐาน
  {
    console.log('1. ทดสอบ Cache Hit และ Miss พื้นฐาน...');
    const storage = new MemoryStorageAdapter();
    const cache = new TileCache({ maxBytes: 1024 * 1024, storage });

    const url = 'http://localhost/world.pmtiles';
    const fakeData = new Uint8Array([1, 2, 3, 4, 5]).buffer;

    const miss = await cache.get(url, 0, 5);
    assert.strictEqual(miss, null, 'ต้องได้ null เมื่อยังไม่มีในแคช');

    await cache.put(url, 0, 5, fakeData, { etag: 'etag-1' });

    const hit = await cache.get(url, 0, 5);
    assert.notStrictEqual(hit, null, 'ต้องพบข้อมูลในแคช');
    assert.strictEqual(new Uint8Array(hit.data)[0], 1, 'ข้อมูลต้องตรงกับที่บันทึก');
    assert.strictEqual(hit.etag, 'etag-1', 'etag ต้องตรงกับที่บันทึก');

    const stats = await cache.getStats();
    assert.strictEqual(stats.hits, 1, 'hits ต้องเป็น 1');
    assert.strictEqual(stats.misses, 1, 'misses ต้องเป็น 1');
    assert.strictEqual(stats.totalBytes, 5, 'totalBytes ต้องเท่ากับ 5');
    console.log('   ผ่าน: Hit และ Miss ทำงานถูกต้อง');
  }

  // 2. ทดสอบการจำกัดเพดานขนาดและการลบรายการเก่า (LRU Eviction)
  {
    console.log('2. ทดสอบเพดานขนาด (Quota Ceiling) และ LRU Eviction...');
    const storage = new MemoryStorageAdapter();
    // จำกัดเพดานแคชไว้ที่ 20 ไบต์
    const cache = new TileCache({ maxBytes: 20, storage });

    const url = 'http://localhost/test.pmtiles';
    const data10 = new Uint8Array(10).fill(1).buffer;
    const data8 = new Uint8Array(8).fill(2).buffer;
    const data7 = new Uint8Array(7).fill(3).buffer;

    // บันทึกชิ้นที่ 1 (10 ไบต์) -> รวม 10 ไบต์ (<= 20)
    await cache.put(url, 0, 10, data10);
    // บันทึกชิ้นที่ 2 (8 ไบต์) -> รวม 18 ไบต์ (<= 20)
    await cache.put(url, 10, 8, data8);

    let stats = await cache.getStats();
    assert.strictEqual(stats.totalBytes, 18, 'ขนาดรวมต้องเป็น 18 ไบต์');
    assert.strictEqual(stats.entryCount, 2, 'มี 2 รายการ');

    // บันทึกชิ้นที่ 3 (7 ไบต์) -> รวม 18 + 7 = 25 > 20 ไบต์ -> ต้องขับชิ้นที่ 1 (LRU) ออก
    await cache.put(url, 18, 7, data7);

    const check1 = await cache.get(url, 0, 10);
    assert.strictEqual(check1, null, 'ชิ้นแรกต้องถูก evict ออกเพราะเก่าสุด');

    const check2 = await cache.get(url, 10, 8);
    assert.notStrictEqual(check2, null, 'ชิ้นที่สองต้องยังอยู่');

    const check3 = await cache.get(url, 18, 7);
    assert.notStrictEqual(check3, null, 'ชิ้นที่สามต้องยังอยู่');

    stats = await cache.getStats();
    assert.strictEqual(stats.totalBytes, 15, 'ขนาดรวมต้องเหลือ 8 + 7 = 15 ไบต์');
    assert.strictEqual(stats.entryCount, 2, 'มี 2 รายการ');
    assert.strictEqual(stats.evictions, 1, 'จำนวน evictions ต้องเป็น 1');
    console.log('   ผ่าน: LRU Eviction ขับรายการเก่าออกตามเพดานที่กำหนด');
  }

  // 3. ทดสอบการเขียนแบบ Concurrent (Serialized Queue ป้องกัน Quota Overrun)
  {
    console.log('3. ทดสอบการเขียนแบบ Concurrent ป้องกัน Quota Overrun...');
    const storage = new MemoryStorageAdapter();
    // จำกัดเพดานแคชไว้ที่ 25 ไบต์
    const cache = new TileCache({ maxBytes: 25, storage });

    const url = 'http://localhost/concurrent.pmtiles';
    // ส่ง 10 คำขอพร้อมกัน ขนาดชิ้นละ 10 ไบต์ (รวม 100 ไบต์)
    const promises = [];
    for (let i = 0; i < 10; i++) {
      const data = new Uint8Array(10).fill(i).buffer;
      promises.push(cache.put(url, i * 10, 10, data));
    }
    await Promise.all(promises);

    const stats = await cache.getStats();
    assert.ok(stats.totalBytes <= 25, `ขนาดรวม (${stats.totalBytes}) ต้องไม่เกินเพดาน 25 ไบต์`);
    assert.ok(stats.evictions >= 7, `ต้องมีการ evict รายการเก่าออกอย่างน้อย 7 ครั้ง (พบ: ${stats.evictions})`);
    console.log(`   ผ่าน: การเขียน 10 รายการพร้อมกันถูก serialize และขนาดสุดท้าย (${stats.totalBytes} B) ไม่เกินเพดาน`);
  }

  // 4. ทดสอบกรณีเกิด QuotaExceededError จำลอง
  {
    console.log('4. ทดสอบการจัดการ QuotaExceededError จำลอง...');
    const storage = new MemoryStorageAdapter({ simulateQuotaError: true });
    const cache = new TileCache({ maxBytes: 100, storage });

    const url = 'http://localhost/quota.pmtiles';
    const fakeData = new Uint8Array(10).buffer;

    // ต้องไม่ throw error ออกมาจนระบบหลักล่ม แต่จัดการอย่างปลอดภัย
    await cache.put(url, 0, 10, fakeData);
    console.log('   ผ่าน: QuotaExceededError ถูกดักจับและจัดการอย่างนุ่มนวล');
  }

  // 5. ทดสอบการยกเลิกคำขอผ่าน AbortSignal
  {
    console.log('5. ทดสอบการยกเลิกคำขอผ่าน AbortSignal...');
    const storage = new MemoryStorageAdapter();
    const cache = new TileCache({ maxBytes: 1000, storage });

    const mockSource = {
      getKey: () => 'http://localhost/mock.pmtiles',
      getBytes: async (offset, length, signal) => {
        if (signal && signal.aborted) {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          throw err;
        }
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 50);
          if (signal) {
            signal.addEventListener('abort', () => {
              clearTimeout(timer);
              const err = new Error('The operation was aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }
        });
        return { data: new Uint8Array(length).buffer };
      },
    };

    const cachedSource = new CachedSource(mockSource, cache);

    const preAborted = new AbortController();
    preAborted.abort();
    let preAbortedCaught = false;
    try {
      await cachedSource.getBytes(0, 10, preAborted.signal);
    } catch (err) {
      if (err.name === 'AbortError') {
        preAbortedCaught = true;
      }
    }
    assert.strictEqual(preAbortedCaught, true, 'ต้องโยน AbortError เมื่อ signal ถูก abort ก่อนเริ่ม');

    const midAbort = new AbortController();
    setTimeout(() => midAbort.abort(), 10);
    let midAbortedCaught = false;
    try {
      await cachedSource.getBytes(10, 20, midAbort.signal);
    } catch (err) {
      if (err.name === 'AbortError') {
        midAbortedCaught = true;
      }
    }
    assert.strictEqual(midAbortedCaught, true, 'ต้องโยน AbortError เมื่อ signal ถูก abort ระหว่างทำงาน');
    console.log('   ผ่าน: AbortSignal ยกเลิกการทำงานได้สมบูรณ์ทั้งก่อนและระหว่างทำ');
  }

  // 6. ทดสอบการตรวจสอบ ETag และ Invalidation
  {
    console.log('6. ทดสอบการตรวจสอบ ETag และ Invalidation...');
    const storage = new MemoryStorageAdapter();
    const cache = new TileCache({ maxBytes: 1000, storage });
    const url = 'http://localhost/etag.pmtiles';

    await cache.put(url, 0, 10, new Uint8Array(10).buffer, { etag: 'v1' });

    let fetchedV2 = false;
    const mockSource = {
      getKey: () => url,
      getBytes: async (offset, length, signal, etag) => {
        fetchedV2 = true;
        return { data: new Uint8Array(length).fill(9).buffer, etag: 'v2' };
      },
    };

    const cachedSource = new CachedSource(mockSource, cache, { etag: 'v1' });

    // ขอด้วย etag: v1 -> hit
    const resV1 = await cachedSource.getBytes(0, 10, null, 'v1');
    assert.strictEqual(resV1.etag, 'v1', 'ได้แคช v1');
    assert.strictEqual(fetchedV2, false, 'ไม่ดึงเครือข่าย');

    // ขอด้วย etag: v2 -> mismatch -> ต้องดึงจาก mockSource
    const resV2 = await cachedSource.getBytes(0, 10, null, 'v2');
    assert.strictEqual(resV2.etag, 'v2', 'ได้ข้อมูลใหม่ v2');
    assert.strictEqual(fetchedV2, true, 'ต้องดึงจาก source ใหม่เมื่อ etag เปลี่ยน');
    console.log('   ผ่าน: ตรวจสอบและสลับ ETag ได้ถูกต้อง');
  }

  // 7. ทดสอบการล้างแคช (Clear) และการคืนค่าสถิติ
  {
    console.log('7. ทดสอบการล้างแคชและการคำนวณสถิติ...');
    const storage = new MemoryStorageAdapter();
    const cache = new TileCache({ maxBytes: 1000, storage });
    const url = 'http://localhost/clear.pmtiles';

    await cache.put(url, 0, 15, new Uint8Array(15).buffer);
    await cache.put(url, 15, 25, new Uint8Array(25).buffer);

    let stats = await cache.getStats();
    assert.strictEqual(stats.totalBytes, 40, 'ขนาดต้องเป็น 40');
    assert.strictEqual(stats.entryCount, 2, 'มี 2 รายการ');

    await cache.clear();

    stats = await cache.getStats();
    assert.strictEqual(stats.totalBytes, 0, 'หลังล้างแคช ขนาดต้องเป็น 0');
    assert.strictEqual(stats.entryCount, 0, 'หลังล้างแคช จำนวนต้องเป็น 0');
    assert.strictEqual(stats.hits, 0, 'hits รีเซ็ต');
    console.log('   ผ่าน: ล้างแคชและรีเซ็ตสถิติเรียบร้อย');
  }

  // 8. ทดสอบหลาย cache instance เขียนพร้อมกัน (Concurrent Cross-Instance Locking)
  {
    console.log('8. ทดสอบหลาย cache instance เขียนพร้อมกัน (Concurrent)...');
    const sharedStorage = new MemoryStorageAdapter();
    const cache1 = new TileCache({ maxBytes: 30, storage: sharedStorage });
    const cache2 = new TileCache({ maxBytes: 30, storage: sharedStorage });

    await Promise.all([
      cache1.put('http://localhost/shared.pmtiles', 0, 20, new Uint8Array(20).buffer),
      cache2.put('http://localhost/shared.pmtiles', 20, 20, new Uint8Array(20).buffer),
    ]);
    const totalBytesAfter = await sharedStorage.getTotalBytes();
    assert.strictEqual(totalBytesAfter <= 30, true, `ขนาดรวม (${totalBytesAfter} B) ต้องไม่เกิน 30 B`);
    assert.strictEqual(totalBytesAfter, 20, 'ต้อง evict เหลือ 1 รายการ (20 B)');
    console.log('   ผ่าน: หลาย instance เขียนพร้อมกันเคารพเพดานร่วมกันอย่างถูกต้อง');
  }

  // 9. ทดสอบเขียนทับ key เดิมโดยไม่ขับรายการอื่นทิ้งเกินจำเป็น
  {
    console.log('9. ทดสอบเขียนทับ key เดิมโดยไม่ evict รายการอื่นเกินจำเป็น...');
    const storage = new MemoryStorageAdapter();
    const cache = new TileCache({ maxBytes: 20, storage });
    const url = 'http://localhost/overwrite.pmtiles';

    await cache.put(url, 0, 10, new Uint8Array(10).fill(1).buffer);
    await cache.put(url, 10, 10, new Uint8Array(10).fill(2).buffer);

    // เขียนทับ B ขนาดเท่าเดิม 10 B -> ไม่ควรขับ A ทิ้ง
    await cache.put(url, 10, 10, new Uint8Array(10).fill(3).buffer);

    const a = await cache.get(url, 0, 10);
    const b = await cache.get(url, 10, 10);
    assert.notStrictEqual(a, null, 'รายการ A ต้องไม่ถูก evict เมื่อเขียนทับ B ขนาดเท่าเดิม');
    assert.notStrictEqual(b, null, 'รายการ B ต้องยังอยู่');
    assert.strictEqual(new Uint8Array(b.data)[0], 3, 'ข้อมูล B ต้องถูกอัปเดต');
    assert.strictEqual(await storage.getTotalBytes(), 20, 'ขนาดรวมยังเป็น 20 B');
    console.log('   ผ่าน: เขียนทับ key เดิมคำนวณขนาดสุทธิถูกต้อง');
  }

  // 10. ทดสอบ Abort ระหว่างรออ่าน cache hit
  {
    console.log('10. ทดสอบ Abort ระหว่างรออ่าน cache hit...');
    const baseStorage = new MemoryStorageAdapter();
    const slowStorage = {
      get: async (key) => {
        await new Promise((r) => setTimeout(r, 30));
        return baseStorage.get(key);
      },
      set: (k, d, m) => baseStorage.set(k, d, m),
      delete: (k) => baseStorage.delete(k),
      clear: () => baseStorage.clear(),
      getAllKeys: () => baseStorage.getAllKeys(),
      getMetadata: (k) => baseStorage.getMetadata(k),
      getAllMetadata: () => baseStorage.getAllMetadata(),
      getTotalBytes: () => baseStorage.getTotalBytes(),
    };
    const cache = new TileCache({ maxBytes: 1000, storage: slowStorage });
    const url = 'http://localhost/abort-hit.pmtiles';
    await cache.put(url, 0, 10, new Uint8Array(10).buffer);

    const cachedSource = new CachedSource(url, cache);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);

    let abortCaught = false;
    try {
      await cachedSource.getBytes(0, 10, controller.signal);
    } catch (err) {
      if (err.name === 'AbortError') abortCaught = true;
    }
    assert.strictEqual(abortCaught, true, 'ต้องโยน AbortError เมื่อ abort ระหว่าง await cache hit');
    console.log('   ผ่าน: Abort ระหว่าง cache hit ถูกยกเลิกถูกต้อง');
  }

  // 11. ทดสอบส่ง EtagMismatch และ invalidate เมื่อเซิร์ฟเวอร์ตอบ 412 หรือ ETag เปลี่ยน
  {
    console.log('11. ทดสอบ EtagMismatch และ invalidate เมื่อ ETag เปลี่ยน / HTTP 412...');
    const storage = new MemoryStorageAdapter();
    const cache = new TileCache({ maxBytes: 1000, storage });
    const url = 'http://localhost/etag-http.pmtiles';

    await cache.put(url, 0, 16, new Uint8Array(16).fill(1).buffer, { etag: 'v1' });

    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () =>
        new Response(new Uint8Array(8).fill(2), {
          status: 206,
          headers: {
            'Content-Range': 'bytes 16-23/100',
            'ETag': 'v2',
          },
        });

      const cachedSource = new CachedSource(url, cache, { etag: 'v1' });
      let etagErr = null;
      try {
        await cachedSource.getBytes(16, 8, null, 'v1');
      } catch (err) {
        etagErr = err;
      }
      assert.strictEqual(etagErr instanceof EtagMismatch, true, 'ต้องโยน EtagMismatch เมื่อ ETag เปลี่ยน');
      assert.strictEqual((await cache.getStats()).entryCount, 0, 'แคชเก่าของ URL ต้องถูกล้างทันที');

      // ทดสอบ HTTP 412
      await cache.put(url, 0, 16, new Uint8Array(16).fill(1).buffer, { etag: 'v1' });
      globalThis.fetch = async () => new Response(null, { status: 412, headers: { 'ETag': 'v2' } });
      let err412 = null;
      try {
        await cachedSource.getBytes(16, 8, null, 'v1');
      } catch (err) {
        err412 = err;
      }
      assert.strictEqual(err412 instanceof EtagMismatch, true, 'HTTP 412 ต้องโยน EtagMismatch');
      assert.strictEqual((await cache.getStats()).entryCount, 0, 'แคชต้องถูกล้างเมื่อ 412');
    } finally {
      globalThis.fetch = origFetch;
    }
    console.log('   ผ่าน: EtagMismatch และการล้างแคชทำงานสอดคล้องกับ PMTiles');
  }

  // 12. ทดสอบปฏิเสธ HTTP 200 ทั้งไฟล์หรือ Content-Range ไม่ตรงคำขอ
  {
    console.log('12. ทดสอบปฏิเสธ HTTP 200 ทั้ง archive หรือ Content-Range ผิดช่วง...');
    const storage = new MemoryStorageAdapter();
    const cache = new TileCache({ maxBytes: 1000, storage });
    const url = 'http://localhost/range-check.pmtiles';
    const cachedSource = new CachedSource(url, cache);

    const origFetch = globalThis.fetch;
    try {
      // กรณี server ตอบ HTTP 200 (8 B) สำหรับคำขอ offset=4, len=2
      globalThis.fetch = async () => new Response(new Uint8Array(8), { status: 200, headers: { 'Content-Length': '8' } });
      await assert.rejects(
        () => cachedSource.getBytes(4, 2),
        /HTTP 200/,
        'ต้องปฏิเสธ HTTP 200 เมื่อ offset != 0'
      );
      assert.strictEqual((await cache.getStats()).entryCount, 0, 'ห้ามแคชข้อมูลที่ขอบเขตผิด');

      // กรณี server ตอบ HTTP 206 แต่ Content-Range ผิดช่วง
      globalThis.fetch = async () =>
        new Response(new Uint8Array(8), { status: 206, headers: { 'Content-Range': 'bytes 0-7/8' } });
      await assert.rejects(
        () => cachedSource.getBytes(4, 2),
        /ช่วงไบต์/,
        'ต้องปฏิเสธ Content-Range ที่ไม่ตรงคำขอ'
      );
      assert.strictEqual((await cache.getStats()).entryCount, 0, 'ห้ามแคชข้อมูลที่ Content-Range ผิด');

      // กรณี server ตอบ HTTP 206 โดยไม่มี Content-Range
      globalThis.fetch = async () => new Response(new Uint8Array(4), { status: 206 });
      await assert.rejects(
        () => cachedSource.getBytes(4, 4),
        /Content-Range/,
        'ต้องปฏิเสธ HTTP 206 ที่ไม่ระบุ Content-Range'
      );
      assert.strictEqual((await cache.getStats()).entryCount, 0, 'ห้ามแคช 206 ที่ไม่มี Content-Range');

      // กรณี server ตอบช่วงสั้นกว่าคำขอและไม่ใช่จุดสิ้นสุดไฟล์ (4-5/100 สำหรับคำขอ 4+4)
      globalThis.fetch = async () =>
        new Response(new Uint8Array(2), { status: 206, headers: { 'Content-Range': 'bytes 4-5/100' } });
      await assert.rejects(
        () => cachedSource.getBytes(4, 4),
        /ไม่ครบ/,
        'ต้องปฏิเสธช่วงไบต์ที่สั้นกว่าคำขอเมื่อไม่ใช่ EOF'
      );
      assert.strictEqual((await cache.getStats()).entryCount, 0, 'ห้ามแคชข้อมูลไม่ครบช่วงใต้ key ช่วงเต็ม');

      // กรณีจุดสิ้นสุดไฟล์จริง (เช่น archive ขนาดเล็ก 4 B ขอ 0+16 ได้ bytes 0-3/4) -> ต้องผ่านและแคชได้ 4 B
      globalThis.fetch = async () =>
        new Response(new Uint8Array([1, 2, 3, 4]), { status: 206, headers: { 'Content-Range': 'bytes 0-3/4' } });
      const eofRes = await cachedSource.getBytes(0, 16);
      assert.strictEqual(eofRes.data.byteLength, 4, 'อ่านช่วงสิ้นสุดไฟล์ (EOF) ต้องสำเร็จ');
      assert.strictEqual((await cache.getStats()).totalBytes, 4, 'ขนาดในแคชต้องเท่ากับ 4 B');
    } finally {
      globalThis.fetch = origFetch;
    }
    console.log('   ผ่าน: ตรวจสอบขอบเขต HTTP 200/206, Content-Range, ข้อมูลไม่ครบ และ EOF ถูกต้อง');
  }

  console.log('--- ผ่านการทดสอบ pollen-cache ทั้งหมด 12/12 ข้อเรียบร้อย ---');
}

runTests().catch((err) => {
  console.error('การทดสอบล้มเหลว:', err);
  process.exit(1);
});
