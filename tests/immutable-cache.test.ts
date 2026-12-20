import { describe, expect, it } from 'vitest'
import { immutableAssetCacheControl } from '../src/gateway/proxy.js'

const IMMUTABLE = 'public, max-age=31536000, immutable'

describe('immutable LAN/HTTP asset cache policy', () => {
  it('marks content-hashed assets and rev-versioned static files immutable', () => {
    expect(immutableAssetCacheControl('/assets/index-BX2k3_a9.js')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/assets/app.3f9a2c1b.css')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/assets/logo-abcdef12.png')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/plugins/app.js?rev=r1')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/assets/index-BX2k3_a9.js?rev=r2')).toBe(IMMUTABLE)
  })

  it('leaves unversioned, dynamic, and service routes alone', () => {
    expect(immutableAssetCacheControl('/assets/site.js')).toBeUndefined()
    expect(immutableAssetCacheControl('/plugins/plain.js')).toBeUndefined()
    expect(immutableAssetCacheControl('/plugins/app.js?rev=bad%20rev')).toBeUndefined()
    expect(immutableAssetCacheControl('/')).toBeUndefined()
    expect(immutableAssetCacheControl('/index.html')).toBeUndefined()
    expect(immutableAssetCacheControl('/rc/boot.js?rev=r1')).toBeUndefined()
    expect(immutableAssetCacheControl('/api/state?rev=r1')).toBeUndefined()
    expect(immutableAssetCacheControl('/assets/a-abc123.txt')).toBeUndefined()
    expect(immutableAssetCacheControl(undefined)).toBeUndefined()
  })
})
