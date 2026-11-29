import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The physics library (`src/lib`, `src/engine`) must not know which UI library the application
 * uses. What counts as debug UI beyond the library's own marker is the application's decision,
 * made in `src/app`. See docs/adr/0001-debug-ui-is-outside-the-simulation.md.
 */

const ROOT = join(__dirname, '..')
const LIBRARY_DIRECTORIES = ['lib', 'engine']
/** Names that belong to the application's UI library, not to the physics. */
const UI_LIBRARY_TRACES = /mantine|data-portal/i

const sourceFiles = (directory: string): string[] =>
  readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })

describe('physics library layering', () => {
  it('finds library sources to check', () => {
    const files = LIBRARY_DIRECTORIES.flatMap((directory) => sourceFiles(join(ROOT, directory)))
    expect(files.length).toBeGreaterThan(20)
  })

  it('does not mention the application UI library anywhere in src/lib or src/engine', () => {
    const offenders = LIBRARY_DIRECTORIES.flatMap((directory) => sourceFiles(join(ROOT, directory)))
      .filter((file) => UI_LIBRARY_TRACES.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file))

    expect(offenders).toEqual([])
  })
})
