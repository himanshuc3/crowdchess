import { describe, expect, it } from 'vitest'
import { videoIdFromLink } from './stream-link'

const ID = 'dQw4w9WgXcQ'

describe('videoIdFromLink', () => {
  it.each([
    [`https://www.youtube.com/watch?v=${ID}`],
    [`https://youtube.com/watch?v=${ID}&t=30s`],
    [`https://m.youtube.com/watch?feature=share&v=${ID}`],
    [`https://youtu.be/${ID}`],
    [`https://youtu.be/${ID}?si=abc`],
    [`https://www.youtube.com/live/${ID}`],
    [`https://www.youtube.com/live/${ID}?feature=share`],
    [`https://www.youtube.com/embed/${ID}`],
    [`https://studio.youtube.com/video/${ID}/livestreaming`],
    [`youtube.com/watch?v=${ID}`], // pasted without the scheme
    [`  ${ID}  `], // the bare id, with stray spaces
  ])('finds the id in %s', (input) => expect(videoIdFromLink(input)).toBe(ID))

  it.each([[''], ['   '], ['hello'], ['https://example.com/watch?v=dQw4w9WgXcQ'], ['https://www.youtube.com/'], ['https://www.youtube.com/watch?v=short'], ['not a url at all'], [`https://youtube.com.evil.example/watch?v=${ID}`]])(
    'finds nothing in %j',
    (input) => expect(videoIdFromLink(input)).toBeNull(),
  )
})
