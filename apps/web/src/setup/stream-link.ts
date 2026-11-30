const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

/**
 * The YouTube video id in whatever the streamer pasted: a watch, live, embed or short link, or the bare id.
 * A live stream's broadcast id is its video id, so this is how a pasted link is matched to a stream.
 */
export function videoIdFromLink(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  if (VIDEO_ID.test(text)) return text
  let url: URL
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  const host = url.hostname.replace(/^(www|m)\./, '')
  let id: string | null = null
  if (host === 'youtu.be') id = url.pathname.split('/')[1] ?? null
  else if (host === 'youtube.com' || host === 'studio.youtube.com') {
    id = url.searchParams.get('v')
    if (!id) {
      const [kind, value] = url.pathname.split('/').filter(Boolean)
      if (kind === 'live' || kind === 'embed' || kind === 'shorts' || kind === 'video') id = value ?? null
    }
  }
  return id && VIDEO_ID.test(id) ? id : null
}
