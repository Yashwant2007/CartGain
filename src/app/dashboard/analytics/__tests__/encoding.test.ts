/**
 * @jest-environment node
 */
import { readFileSync } from 'fs'
import path from 'path'

const analyticsPagePath = path.join(process.cwd(), 'src/app/dashboard/analytics/page.tsx')

describe('analytics page encoding', () => {
  it('keeps the page ASCII-only so currency and icon text cannot be mojibaked again', () => {
    const source = readFileSync(analyticsPagePath, 'utf8').replace(/^\uFEFF/, '')
    const nonAscii = source.match(/[^\x00-\x7F]/)

    expect(nonAscii).toBeNull()
  })
})
