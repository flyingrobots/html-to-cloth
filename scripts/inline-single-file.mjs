#!/usr/bin/env node
// Folds a Vite build (one HTML file, one script, one stylesheet) into a single HTML file that
// needs no server, and adds the inline script that lets the page save copies of itself.
//
// Usage: node scripts/inline-single-file.mjs <build-dir> <html-name> <output-name>

import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const [buildDir, htmlName, outputName] = process.argv.slice(2)
if (!buildDir || !htmlName || !outputName) {
  console.error('usage: inline-single-file.mjs <build-dir> <html-name> <output-name>')
  process.exit(2)
}

const read = (relative) => readFile(path.join(buildDir, relative), 'utf8')

// Inside a <script> element the HTML parser looks only for the closing tag and for comment
// openers, so those are the two sequences inline code must not contain. `<\/` and `<\!` mean the
// same as `</` and `<!` inside JavaScript strings, templates and regular expressions.
const safeInScript = (code) => code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
const safeInStyle = (css) => css.replace(/<\/(style)/gi, '<\\/$1')

let html = await read(htmlName)
let scripts = 0
let styles = 0

const scriptTag = /<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g
const styleTag = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>/g

const scriptSources = [...html.matchAll(scriptTag)]
const styleSources = [...html.matchAll(styleTag)]
const inlined = new Map()
for (const match of [...scriptSources, ...styleSources]) {
  inlined.set(match[1], await read(match[1]))
}

// Function replacers: a `$` in the bundle must not be read as a replacement pattern.
html = html.replace(scriptTag, (_tag, src) => {
  scripts += 1
  return `<script type="module">${safeInScript(inlined.get(src))}</script>`
})
html = html.replace(styleTag, (_tag, href) => {
  styles += 1
  return `<style>${safeInStyle(inlined.get(href))}</style>`
})

if (scripts !== 1) throw new Error(`expected exactly one script to inline, found ${scripts}`)

// Runs while the parser is still on the last element of the page, before the module script (which
// is deferred) has changed anything: the serialised document is the file as it was written.
const keepSource =
  '<script>window.__LAUNDRY_SOURCE__="<!doctype html>\\n"+document.documentElement.outerHTML+"\\n"</script>'
if (!html.includes('</body>')) throw new Error('the page has no </body> to put the source keeper before')
html = html.replace('</body>', () => `${keepSource}</body>`)

const external = [...html.matchAll(/<(?:script|link|img|iframe|source)\b[^>]*\b(?:src|href)="([^"]*)"/g)]
  .map((match) => match[1])
  .filter((target) => !target.startsWith('data:'))
if (external.length > 0) throw new Error(`the page still refers to other files: ${external.join(', ')}`)

for (const entry of await readdir(buildDir)) {
  await rm(path.join(buildDir, entry), { recursive: true, force: true })
}
const outputPath = path.join(buildDir, outputName)
await writeFile(outputPath, html)
console.log(`${outputPath}: ${(Buffer.byteLength(html) / 1024).toFixed(0)} KiB, ${scripts} script and ${styles} stylesheet inlined`)
