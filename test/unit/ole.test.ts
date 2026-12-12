import { describe, it, expect } from 'vitest'
import { isOle, oleHasStream, isEncryptedOfficePackage } from '../../src/core/ole'
import { buildOle, OLE_SIGNATURE } from './_ole-fixture'

describe('isOle', () => {
  it('checks the compound-file signature', () => {
    expect(isOle(Uint8Array.from(OLE_SIGNATURE))).toBe(true)
    expect(isOle(Uint8Array.from([0x50, 0x4b, 3, 4]))).toBe(false)
    expect(isOle(Uint8Array.from([0xd0, 0xcf]))).toBe(false)
    expect(isOle(new Uint8Array(0))).toBe(false)
  })
})

describe('oleHasStream', () => {
  it('finds a stream in the first sector', () => {
    const ole = buildOle({ streams: ['Workbook'] })
    expect(oleHasStream(ole, 'Workbook')).toBe(true)
    expect(oleHasStream(ole, 'WordDocument')).toBe(false)
  })

  it('finds a stream whose directory lies beyond the first 8 KB', () => {
    const ole = buildOle({ streams: ['EncryptedPackage'], dirSector: 40 })
    expect(ole.length).toBeGreaterThan(8192 * 2)
    expect(oleHasStream(ole, 'EncryptedPackage')).toBe(true)
  })

  it('honours the sector shift (4096-byte sectors)', () => {
    const ole = buildOle({ streams: ['WordDocument'], shift: 12, dirSector: 5 })
    expect(oleHasStream(ole, 'WordDocument')).toBe(true)
  })

  it('still finds names in the first 8 KB of a header-less blob', () => {
    const name = [...'Workbook'].flatMap((c) => [c.charCodeAt(0), 0])
    const bytes = Uint8Array.from([...OLE_SIGNATURE, ...new Array(16).fill(0), ...name])
    expect(oleHasStream(bytes, 'Workbook')).toBe(true)
  })

  it('survives malformed directory pointers', () => {
    const bad = buildOle({ streams: ['Workbook'] })
    const view = new DataView(bad.buffer)
    view.setUint32(0x30, 0xffffffff, true) // far beyond the end
    expect(oleHasStream(bad, 'Workbook')).toBe(true) // still in the first 8 KB
    view.setUint16(0x1e, 60, true) // absurd shift
    expect(oleHasStream(bad, 'Nope')).toBe(false)
    view.setUint32(0x30, 0xfffffffe, true) // end-of-chain marker
    view.setUint16(0x1e, 9, true)
    expect(oleHasStream(bad, 'Nope')).toBe(false)
    expect(oleHasStream(Uint8Array.from(OLE_SIGNATURE), 'Workbook')).toBe(false) // truncated header
  })
})

describe('isEncryptedOfficePackage', () => {
  it('needs both EncryptedPackage and EncryptionInfo streams', () => {
    expect(isEncryptedOfficePackage(buildOle({ streams: ['EncryptionInfo', 'EncryptedPackage'] }))).toBe(true)
    expect(isEncryptedOfficePackage(buildOle({ streams: ['EncryptedPackage'] }))).toBe(false)
    expect(isEncryptedOfficePackage(buildOle({ streams: ['Workbook'] }))).toBe(false)
  })

  it('finds streams beyond 8 KB', () => {
    const ole = buildOle({ streams: ['EncryptionInfo', 'EncryptedPackage'], dirSector: 40 })
    expect(isEncryptedOfficePackage(ole)).toBe(true)
  })

  it('is false for non-OLE bytes', () => {
    expect(isEncryptedOfficePackage(Uint8Array.from([0x50, 0x4b, 3, 4, 0, 0]))).toBe(false)
  })
})
