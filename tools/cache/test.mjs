import assert from 'node:assert';
import { TileCache, MemoryStorageAdapter, CachedSource } from './index.mjs';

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

  // 3. ทดสอบกรณีเกิด QuotaExceededError จำลอง
  {
    console.log('3. ทดสอบการจัดการ QuotaExceededError จำลอง...');
    const storage = new MemoryStorageAdapter({ simulateQuotaError: true });
    const cache = new TileCache({ maxBytes: 100, storage });

    const url = 'http://localhost/quota.pmtiles';
    const fakeData = new Uint8Array(10).buffer;

    // ต้องไม่ throw error ออกมาจนระบบหลักล่ม แต่จัดการอย่างปลอดภัย
    await cache.put(url, 0, 10, fakeData);
    console.log('   ผ่าน: QuotaExceededError ถูกดักจับและจัดการอย่างนุ่มนวล');
  }

  // 4. ทดสอบการยกเลิกคำขอผ่าน AbortSignal
  {
    console.log('4. ทดสอบการยกเลิกคำขอผ่าน AbortSignal...');
    const storage = new MemoryStorageAdapter();
    const cache = new TileCache({ maxBytes: 1000, storage });

    // จำลอง mock raw source ที่รองรับ signal
    const mockSource = {
      getKey: () => 'http://localhost/mock.pmtiles',
      getBytes: async (offset, length, signal) => {
        if (signal && signal.aborted) {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          throw err;
        }
        // จำลองเวลาหน่วง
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

    // กรณี abort ก่อนเริ่ม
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

    // กรณี abort ระหว่างดึงข้อมูล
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

  // 5. ทดสอบการล้างแคช (Clear) และการคืนค่าสถิติ
  {
    console.log('5. ทดสอบการล้างแคชและการคำนวณสถิติ...');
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

  console.log('--- ผ่านการทดสอบ pollen-cache ทั้งหมด 5/5 ข้อเรียบร้อย ---');
}

runTests().catch((err) => {
  console.error('การทดสอบล้มเหลว:', err);
  process.exit(1);
});
