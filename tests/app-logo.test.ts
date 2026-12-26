import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { DSH_CARRY_LOGO_DATA_URL } from '../src/client/components/dsh-carry-logo.js'
function decodeRgbaPng(dataUrl: string): { width: number; height: number; rgba: Uint8Array } {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
  expect(match).not.toBeNull()
  const png = Buffer.from(match![1]!, 'base64')
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idat: Buffer[] = []
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const chunk = png.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0)
      height = chunk.readUInt32BE(4)
      bitDepth = chunk[8]!
      colorType = chunk[9]!
      interlace = chunk[12]!
    } else if (type === 'IDAT') {
      idat.push(chunk)
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + length
  }
  expect({ width, height, bitDepth, colorType, interlace }).toEqual({
    width: 96,
    height: 96,
    bitDepth: 8,
    colorType: 6,
    interlace: 0,
  })
  const raw = inflateSync(Buffer.concat(idat))
  const bpp = 4
  const stride = width * bpp
  expect(raw.length).toBe(height * (stride + 1))
  const rgba = new Uint8Array(height * stride)
  let pos = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++]!
    const row = y * stride
    for (let x = 0; x < stride; x++) {
      const byte = raw[pos++]!
      const left = x >= bpp ? rgba[row + x - bpp]! : 0
      const up = y > 0 ? rgba[row - stride + x]! : 0
      const upLeft = x >= bpp && y > 0 ? rgba[row - stride + x - bpp]! : 0
      let predictor = 0
      if (filter === 1) predictor = left
      else if (filter === 2) predictor = up
      else if (filter === 3) predictor = (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - upLeft)
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      } else {
        expect(filter).toBe(0)
      }
      rgba[row + x] = (byte + predictor) & 0xff
    }
  }
  return { width, height, rgba }
}

describe('DSH Carry mobile App logo', () => {
  it('ships a 96x96 transparent RGBA mark with an 82x82 centered subject (85.4%)', () => {
    const { width, height, rgba } = decodeRgbaPng(DSH_CARRY_LOGO_DATA_URL)
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    let opaque = 0
    let translucent = 0
    let transparent = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alpha = rgba[(y * width + x) * 4 + 3]!
        if (alpha === 0) {
          transparent++
          continue
        }
        if (alpha === 255) opaque++
        else translucent++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
    const bboxWidth = maxX - minX + 1
    const bboxHeight = maxY - minY + 1
    // The subject fills 82 of 96 pixels per axis and is centered with 7px transparent margins.
    expect({ minX, minY, maxX, maxY }).toEqual({ minX: 7, minY: 7, maxX: 88, maxY: 88 })
    expect(bboxWidth).toBe(82)
    expect(bboxHeight).toBe(82)
    expect(bboxWidth / width).toBeCloseTo(82 / 96, 10)
    expect(bboxHeight / height).toBeCloseTo(82 / 96, 10)
    expect(Number(((bboxWidth / width) * 100).toFixed(1))).toBe(85.4)
    expect(width - 1 - maxX).toBe(minX)
    expect(height - 1 - maxY).toBe(minY)
    // Transparent canvas, anti-aliased LANCZOS edges, and an opaque core all survive.
    expect(transparent).toBeGreaterThan(0)
    expect(translucent).toBeGreaterThan(0)
    expect(opaque).toBeGreaterThan(0)
    for (const [x, y] of [
      [0, 0],
      [width - 1, 0],
      [0, height - 1],
      [width - 1, height - 1],
      [0, 48],
      [width - 1, 48],
      [48, 0],
      [48, height - 1],
    ]) {
      expect(rgba[(y! * width + x!) * 4 + 3]).toBe(0)
    }
  })
})
