import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * docs/architecture.md describes the engine as it is. These checks are the part of that promise a
 * machine can keep: the paths it names exist, and it names every system the controller registers.
 */

const REPO = join(__dirname, '..', '..')
const read = (path: string) => readFileSync(join(REPO, path), 'utf8')

/** Repository paths written in backticks, such as `src/engine/world.ts` or `docs/adr/`. */
const namedPaths = (markdown: string): string[] => {
  const paths = new Set<string>()
  for (const match of markdown.matchAll(/`((?:src|docs|qa)\/[A-Za-z0-9_./-]*)`/g)) paths.add(match[1])
  return [...paths]
}

/** Ids the controller passes to `addSystem`, read from its source. */
const registeredSystemIds = (): string[] => {
  const source = read('src/lib/clothSceneController.ts')
  const constants = new Map<string, string>()
  for (const match of source.matchAll(/static readonly (\w+_SYSTEM_ID) = '([^']+)'/g)) constants.set(match[1], match[2])
  const ids = new Set<string>()
  for (const match of source.matchAll(/addSystem\([^)]*?\bid:\s*(?:'([^']+)'|ClothSceneController\.(\w+))/gs)) {
    const id = match[1] ?? constants.get(match[2])
    if (id) ids.add(id)
  }
  return [...ids]
}

describe('docs/architecture.md', () => {
  const doc = read('docs/architecture.md')

  it('names only paths that exist', () => {
    const paths = namedPaths(doc)
    // Zero paths would make the check below pass without checking anything.
    expect(paths.length).toBeGreaterThan(10)
    expect(paths.filter((path) => !existsSync(join(REPO, path)))).toEqual([])
  })

  it('names every engine system the controller registers', () => {
    const ids = registeredSystemIds()
    // Oracle: the controller registers fifteen systems (see its installRenderPipeline and constructor).
    expect(ids).toHaveLength(15)
    expect(ids.filter((id) => !doc.includes(`\`${id}\``))).toEqual([])
  })

  it('links the scene-boundary decision record', () => {
    expect(doc).toContain('adr/0001-debug-ui-is-outside-the-simulation.md')
  })
})

describe('README.md architecture table', () => {
  it('names only paths that exist', () => {
    const paths = namedPaths(read('README.md'))
    expect(paths.length).toBeGreaterThan(5)
    expect(paths.filter((path) => !existsSync(join(REPO, path)))).toEqual([])
  })
})
