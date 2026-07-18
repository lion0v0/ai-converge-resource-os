import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import EntryPage from './EntryPage'

describe('entry experience', () => {
  it('introduces the product and links to the real workbench', () => {
    const html = renderToStaticMarkup(<EntryPage />)

    expect(html).toContain('<h1 id="entry-title">AI Resource OS</h1>')
    expect(html).toContain('href="/app"')
    expect(html).toContain('aria-label="进入工作台"')
    expect(html).toContain('进入工作台')
  })

  it('renders all four resource-flow chapters as semantic sections', () => {
    const html = renderToStaticMarkup(<EntryPage />)

    for (const id of ['discover', 'review', 'relay', 'manifest']) {
      expect(html).toContain(`id="${id}"`)
      expect(html).toContain(`aria-labelledby="${id}-title"`)
    }
  })

  it('mounts an accessible full-bleed Three.js resource universe', () => {
    const html = renderToStaticMarkup(<EntryPage />)

    expect(html).toContain('data-entry-universe="true"')
    expect(html).toContain('data-renderer="three"')
    expect(html).toContain('<canvas')
    expect(html).toContain('aria-hidden="true"')
  })
})
