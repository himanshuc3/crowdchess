import { describe, it, expect } from 'vitest'
import { NdjsonParseError, parseNdjson } from '../index.js'

const enc = new TextEncoder()

async function collect(chunks: (string | Uint8Array)[]): Promise<unknown[]> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(typeof c === 'string' ? enc.encode(c) : c)
      controller.close()
    },
  })
  const out: unknown[] = []
  for await (const v of parseNdjson(stream)) out.push(v)
  return out
}

describe('parseNdjson', () => {
  it('parses one object per line', async () => {
    expect(await collect(['{"a":1}\n{"b":2}\n'])).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('reassembles lines split across chunks', async () => {
    expect(await collect(['{"type":"gam', 'eState","mo', 'ves":"e2e4"}\n{"x":', '1}\n'])).toEqual([
      { type: 'gameState', moves: 'e2e4' },
      { x: 1 },
    ])
  })

  it('skips blank keep-alive lines', async () => {
    expect(await collect(['\n\n{"a":1}\n\n', '\n{"b":2}\n'])).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('parses a final line with no trailing newline', async () => {
    expect(await collect(['{"a":1}\n{"b":2}'])).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('handles CRLF line endings', async () => {
    expect(await collect(['{"a":1}\r\n{"b":2}\r\n'])).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('decodes a multi-byte character split across chunks', async () => {
    const bytes = enc.encode('{"name":"Zoë ♞"}\n')
    const cut = bytes.indexOf(0xc3) + 1 // between the two bytes of "ë"
    expect(await collect([bytes.slice(0, cut), bytes.slice(cut)])).toEqual([{ name: 'Zoë ♞' }])
  })

  it('yields nothing for an empty stream', async () => {
    expect(await collect([])).toEqual([])
  })

  it('throws NdjsonParseError for invalid JSON, after yielding earlier lines', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('{"a":1}\nnot json\n'))
        c.close()
      },
    })
    const seen: unknown[] = []
    await expect(
      (async () => {
        for await (const v of parseNdjson(stream)) seen.push(v)
      })(),
    ).rejects.toThrow(NdjsonParseError)
    expect(seen).toEqual([{ a: 1 }])
  })

  it('accepts a plain async iterable of bytes', async () => {
    async function* gen() {
      yield enc.encode('{"a":1}\n')
    }
    const out: unknown[] = []
    for await (const v of parseNdjson(gen())) out.push(v)
    expect(out).toEqual([{ a: 1 }])
  })
})
