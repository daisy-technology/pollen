export interface RangeResponse {
  data: ArrayBuffer;
  etag?: string;
  expires?: string;
  cacheControl?: string;
}

export interface RangeMetadata {
  etag?: string;
  cacheControl?: string;
}

export interface CacheEntryMetadata {
  key: string;
  size: number;
  lastUsed: number;
  etag?: string;
  cacheControl?: string;
}

export interface CacheStats {
  totalBytes: number;
  entryCount: number;
  maxBytes: number;
  hits: number;
  misses: number;
  evictions: number;
}

export interface StorageAdapter {
  get(key: string): Promise<RangeResponse | null>;
  set(key: string, data: ArrayBuffer, metadata?: RangeMetadata): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
  getAllKeys(): Promise<string[]>;
  getMetadata(key: string): Promise<CacheEntryMetadata | null>;
  getAllMetadata(): Promise<CacheEntryMetadata[]>;
  getTotalBytes(): Promise<number>;
}

export class MemoryStorageAdapter implements StorageAdapter {
  constructor(options?: { simulateQuotaError?: boolean });
  get(key: string): Promise<RangeResponse | null>;
  set(key: string, data: ArrayBuffer, metadata?: RangeMetadata): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
  getAllKeys(): Promise<string[]>;
  getMetadata(key: string): Promise<CacheEntryMetadata | null>;
  getAllMetadata(): Promise<CacheEntryMetadata[]>;
  getTotalBytes(): Promise<number>;
}

export class IndexedDBStorageAdapter implements StorageAdapter {
  constructor(dbName?: string, storeName?: string);
  get(key: string): Promise<RangeResponse | null>;
  set(key: string, data: ArrayBuffer, metadata?: RangeMetadata): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
  getAllKeys(): Promise<string[]>;
  getMetadata(key: string): Promise<CacheEntryMetadata | null>;
  getAllMetadata(): Promise<CacheEntryMetadata[]>;
  getTotalBytes(): Promise<number>;
}

export interface TileCacheOptions {
  maxBytes?: number;
  storage?: StorageAdapter;
}

export class TileCache {
  maxBytes: number;
  storage: StorageAdapter | null;
  hits: number;
  misses: number;
  evictions: number;
  constructor(options?: TileCacheOptions);
  _getStorage(): Promise<StorageAdapter>;
  get(url: string, offset: number, length: number): Promise<RangeResponse | null>;
  put(url: string, offset: number, length: number, data: ArrayBuffer, metadata?: RangeMetadata): Promise<void>;
  invalidateUrl(url: string): Promise<void>;
  clear(): Promise<void>;
  getStats(): Promise<CacheStats>;
}

export class EtagMismatch extends Error {
  constructor(message?: string);
}

export interface Source {
  getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse>;
  getKey(): string;
}

export interface CachedSourceOptions {
  etag?: string;
  EtagMismatchClass?: new (message?: string) => Error;
}

export class CachedSource implements Source {
  constructor(url: string | Source, cache: TileCache, options?: CachedSourceOptions);
  getKey(): string;
  getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse>;
}
