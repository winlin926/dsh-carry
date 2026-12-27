import { describe, expect, it } from 'vitest'
import { immutableAssetCacheControl as cacheControl } from '../src/gateway/proxy.js'

const immutableAssetCacheControl = (path: string) => cacheControl(new URL(path, 'http://gateway.invalid'))
const IMMUTABLE = 'public, max-age=31536000, immutable'

describe('immutable LAN/HTTP asset cache policy', () => {
  it('marks content-hashed assets, rev-versioned static files, DSH combo batches, and package assets immutable', () => {
    expect(immutableAssetCacheControl('/assets/index-BX2k3_a9.js')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/assets/app.3f9a2c1b.css')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/assets/logo-abcdef12.png')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/plugins/app.js?rev=r1')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/assets/index-BX2k3_a9.js?rev=r2')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/plugins/??@deepseek-ai/dsh-client-modules/client.js&rev=abc123def456')).toBe(
      IMMUTABLE,
    )
    expect(immutableAssetCacheControl('/plugins/??a/client.js,b/client.js&rev=r1')).toBe(IMMUTABLE)
    expect(immutableAssetCacheControl('/plugins/@deepseek-ai/dsh-web-app/assets/icon-0123456789ab.png')).toBe(IMMUTABLE)
  })

  it('leaves unversioned, dynamic, and service routes alone', () => {
    expect(immutableAssetCacheControl('/assets/site.js')).toBeUndefined()
    expect(immutableAssetCacheControl('/plugins/plain.js')).toBeUndefined()
    expect(immutableAssetCacheControl('/plugins/??a/client.js')).toBeUndefined()
    expect(immutableAssetCacheControl('/plugins/??a/client.js&rev=bad%20rev')).toBeUndefined()
    expect(immutableAssetCacheControl('/plugins/app.js?rev=bad%20rev')).toBeUndefined()
    expect(immutableAssetCacheControl('/plugins/@deepseek-ai/dsh-web-app/assets/icon.png')).toBeUndefined()
    expect(immutableAssetCacheControl('/')).toBeUndefined()
    expect(immutableAssetCacheControl('/index.html')).toBeUndefined()
    expect(immutableAssetCacheControl('/rc/boot.js?rev=r1')).toBeUndefined()
    expect(immutableAssetCacheControl('/api/state?rev=r1')).toBeUndefined()
    expect(immutableAssetCacheControl('/assets/a-abc123.txt')).toBeUndefined()
  })
})
