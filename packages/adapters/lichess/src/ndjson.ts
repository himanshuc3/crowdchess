import { NdjsonParseError } from './errors.js'

/**
 * Splits a byte stream into NDJSON lines and yields each parsed JSON value.
 *
 * Chunks can end anywhere, including inside a multi-byte character, so bytes are decoded with a
 * streaming decoder and only complete lines are parsed. Blank lines are Lichess keep-alives and
 * are skipped. A final line without a trailing newline is still parsed.
 */
export async function* parseNdjson(
  body: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>,
): AsyncGenerator<unknown> {
  const decoder = new TextDecoder()
  let buffer = ''

  for await (const chunk of toAsyncIterable(body)) {
    buffer += decoder.decode(chunk, { stream: true })
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      const value = parseLine(line)
      if (value !== undefined) yield value
    }
  }
  buffer += decoder.decode()
  const value = parseLine(buffer)
  if (value !== undefined) yield value
}

function parseLine(raw: string): unknown | undefined {
  const line = raw.trim()
  if (line === '') return undefined
  try {
    return JSON.parse(line)
  } catch (err) {
    throw new NdjsonParseError(line, err)
  }
}

function toAsyncIterable(
  body: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>,
): AsyncIterable<Uint8Array> {
  if (Symbol.asyncIterator in body) return body as AsyncIterable<Uint8Array>
  const stream = body as ReadableStream<Uint8Array>
  return {
    async *[Symbol.asyncIterator]() {
      const reader = stream.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) return
          yield value
        }
      } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
      }
    },
  }
}
