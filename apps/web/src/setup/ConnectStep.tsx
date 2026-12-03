import type { Broadcast } from '@crowdchess/contracts'
import { CircleCheckIcon, CircleDashedIcon, ClockIcon, PlayIcon, RefreshCwIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { ApiError } from '@/api/client'
import { ToneBadge } from '@/components/ToneBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useBroadcasts, useLichessVerify, useMe, useYoutubeConnect, useYoutubeStatus } from '@/hooks/useApi'
import { cn } from '@/lib/utils'
import { GOOGLE_ORIGIN, LICHESS_ORIGIN } from '@/pages/OAuthReturn'
import { videoIdFromLink } from './stream-link'

export interface ConnectStepProps {
  value: Broadcast | null
  onChange: (broadcast: Broadcast | null) => void
  onContinue: () => void
  /** Carry on without a stream: no audience chat, so nobody but the streamer can take part. */
  onSkip: () => void
  /** Sends the browser to Google or Lichess. Replaced in tests. */
  onRedirect?: (url: string) => void
}

const Skeleton = () => <div role="status" aria-label="Loading" className="h-40 animate-pulse rounded-base bg-track" />

/**
 * Step 1: prove the Lichess account (the bot accepts a challenge only from it), link the YouTube
 * channel (once), then choose the stream whose chat the audience will use.
 */
export function ConnectStep({ value, onChange, onContinue, onSkip: skipStream, onRedirect = (url) => window.location.assign(url) }: ConnectStepProps) {
  const status = useYoutubeStatus()
  const connected = status.data?.connected === true
  const broadcasts = useBroadcasts(connected)
  const me = useMe()
  const lichess = me.data?.lichessUsername ?? null
  const [skipBlocked, setSkipBlocked] = useState(false)
  // Going on without a stream still needs the Lichess account: there is no game without it.
  const onSkip = () => (lichess ? skipStream() : setSkipBlocked(true))
  const blocker = !lichess ? 'Verify your Lichess account to continue.' : !value ? 'Choose a stream to continue.' : null

  const left = (() => {
    if (status.isPending) return <Skeleton />
    if (status.isError) {
      return (
        <Alert variant="destructive">
          <AlertTitle>Could not check your YouTube connection</AlertTitle>
          <AlertDescription>
            {status.error.message}
            <Button size="sm" variant="neutral" className="mt-2" onClick={() => status.refetch()}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )
    }
    if (!connected) return <NotConnected onRedirect={onRedirect} onSkip={onSkip} />
    return <StreamList broadcasts={broadcasts} value={value} onChange={onChange} onSkip={onSkip} />
  })()

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <section className="grid gap-5">{left}</section>
      <div className="grid gap-6">
        <LichessAccount username={lichess} loading={me.isPending} onRedirect={onRedirect} />
        <ChatConnection connected={connected} channel={status.data?.channelTitle ?? status.data?.channelId ?? null} stream={value} onRedirect={onRedirect} />
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t-(length:--border-width) border-border/30 pt-6 lg:col-span-2">
        <span className="text-sm text-muted-foreground">Step 1 of 3</span>
        <div className="flex flex-wrap items-center gap-4">
          {skipBlocked && !lichess ? (
            <p role="alert" className="text-sm text-danger">
              Verify your Lichess account first: the bot only accepts a challenge from it.
            </p>
          ) : (
            blocker && (
              <p id="continue-blocked" className="text-sm text-muted-foreground">
                {blocker}
              </p>
            )
          )}
          <Button
            size="lg"
            className="font-semibold"
            disabled={Boolean(blocker)}
            aria-describedby={blocker && !(skipBlocked && !lichess) ? 'continue-blocked' : undefined}
            onClick={onContinue}
          >
            Continue to configure
          </Button>
        </div>
      </footer>
    </div>
  )
}

function NotConnected({ onRedirect, onSkip }: Pick<ConnectStepProps, 'onRedirect' | 'onSkip'>) {
  const connect = useYoutubeConnect()
  const notConfigured = connect.error instanceof ApiError && connect.error.status === 503
  const sentSomewhereElse = connect.isSuccess && new URL(connect.data.redirectUrl).origin !== GOOGLE_ORIGIN

  const start = () =>
    connect.mutate(undefined, {
      onSuccess: ({ redirectUrl }) => {
        // The server picks where we go; only ever go to Google.
        if (new URL(redirectUrl).origin === GOOGLE_ORIGIN) onRedirect?.(redirectUrl)
      },
    })

  return (
    <>
      <div>
        <h2 className="font-display text-2xl font-bold">Connect your YouTube channel</h2>
        <p className="mt-2 max-w-xl text-muted-foreground">CrowdChess reads the chat of your live stream to count votes. It only asks to view your account; it never posts.</p>
      </div>
      {notConfigured && (
        <Alert variant="warning">
          <AlertTitle>YouTube is not set up on this server</AlertTitle>
          <AlertDescription>You can still continue without YouTube chat, but viewers will not be able to take part.</AlertDescription>
        </Alert>
      )}
      {connect.isError && !notConfigured && (
        <Alert variant="destructive">
          <AlertTitle>Could not start the connection</AlertTitle>
          <AlertDescription>{connect.error.message}</AlertDescription>
        </Alert>
      )}
      {sentSomewhereElse && (
        <Alert variant="destructive">
          <AlertTitle>Refused to open an unexpected address</AlertTitle>
          <AlertDescription>The server asked to send you somewhere other than Google, so nothing was opened.</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-5">
        <Button size="lg" className="font-semibold" onClick={start} disabled={connect.isPending}>
          {connect.isPending ? 'Opening Google…' : 'Connect YouTube'}
        </Button>
        <SkipLink onSkip={onSkip} />
      </div>
    </>
  )
}

function SkipLink({ onSkip }: { onSkip?: () => void }) {
  return (
    <button type="button" onClick={onSkip} className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
      Continue without a stream
    </button>
  )
}

function StreamList({ broadcasts, value, onChange, onSkip }: { broadcasts: ReturnType<typeof useBroadcasts>; value: Broadcast | null; onChange: ConnectStepProps['onChange']; onSkip: () => void }) {
  const [link, setLink] = useState('')
  const [lookup, setLookup] = useState<{ ok: boolean; text: string } | null>(null)

  if (broadcasts.isPending) return <Skeleton />
  if (broadcasts.isError) {
    const err = broadcasts.error
    const needsConnection = err instanceof ApiError && (err.status === 409 || err.status === 401)
    return (
      <Alert variant="destructive">
        <AlertTitle>{needsConnection ? 'YouTube is not connected' : 'Could not load your streams'}</AlertTitle>
        <AlertDescription>
          {needsConnection ? 'Connect your channel again to continue.' : err.message}
          <Button size="sm" variant="neutral" className="mt-2" onClick={() => (needsConnection ? window.location.reload() : broadcasts.refetch())}>
            {needsConnection ? 'Reload' : 'Try again'}
          </Button>
        </AlertDescription>
      </Alert>
    )
  }

  const rows = broadcasts.data
  const find = () => {
    const id = videoIdFromLink(link)
    if (!id) return setLookup({ ok: false, text: 'That does not look like a YouTube stream link.' })
    const found = rows.find((b) => b.id === id)
    if (!found) return setLookup({ ok: false, text: 'That stream is not one of your channel’s live or upcoming streams.' })
    if (!found.liveChatId) return setLookup({ ok: false, text: 'That stream has no live chat, so viewers could not take part.' })
    onChange(found)
    setLookup({ ok: true, text: `Selected: ${found.title || found.id}` })
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold">Choose the stream to play on</h2>
          <p className="mt-2 max-w-xl text-muted-foreground">We found these on your YouTube channel. CrowdChess will read the chat of the one you pick.</p>
        </div>
        <Button size="sm" variant="neutral" onClick={() => broadcasts.refetch()} disabled={broadcasts.isFetching}>
          <RefreshCwIcon aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-base border-(length:--border-width) border-dashed border-border/40 p-5 text-sm text-muted-foreground">
          No live or upcoming streams. Start one in YouTube Studio, then press Refresh.
        </p>
      ) : (
        <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
          <legend className="sr-only">Streams on your channel</legend>
          {rows.map((b) => (
            <StreamOption key={b.id} broadcast={b} selected={value?.id === b.id} onSelect={() => onChange(b)} />
          ))}
        </fieldset>
      )}

      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <span className="h-px flex-1 bg-border/30" />
        or
        <span className="h-px flex-1 bg-border/30" />
      </div>

      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          find()
        }}
      >
        <label htmlFor="stream-link" className="text-sm font-semibold">
          Paste a stream link
        </label>
        <div className="flex gap-3">
          <Input id="stream-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://youtube.com/live/..." autoComplete="off" spellCheck={false} />
          <Button type="submit" variant="neutral" className="shrink-0">
            Find stream
          </Button>
        </div>
        {lookup && (
          <p role="status" className={cn('text-sm', lookup.ok ? 'text-chart-1' : 'text-danger')}>
            {lookup.text}
          </p>
        )}
      </form>

      <SkipLink onSkip={onSkip} />
    </>
  )
}

function StreamOption({ broadcast: b, selected, onSelect }: { broadcast: Broadcast; selected: boolean; onSelect: () => void }) {
  const usable = Boolean(b.liveChatId)
  const when = b.scheduledStartTime ? new Date(b.scheduledStartTime) : null
  return (
    <label
      className={cn(
        'flex items-center gap-4 rounded-base border-(length:--border-width) border-border/40 bg-secondary-background p-4 transition-colors',
        usable ? 'cursor-pointer hover:border-border' : 'cursor-not-allowed opacity-60',
        selected && 'border-main bg-main/10',
      )}
    >
      <input type="radio" name="stream" aria-label={`Select ${b.title || b.id}`} checked={selected} disabled={!usable} onChange={onSelect} className="size-5 shrink-0 accent-[var(--main)]" />
      <span aria-hidden="true" className="grid h-14 w-24 shrink-0 place-items-center rounded-base bg-track">
        {b.status === 'active' ? <PlayIcon className="size-5" /> : <ClockIcon className="size-5" />}
      </span>
      <span className="grid min-w-0 gap-1">
        <span className="truncate font-bold">{b.title || b.id}</span>
        <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {b.status === 'active' ? (
            <ToneBadge tone="info" className="px-2 py-0 text-[11px]">
              LIVE
            </ToneBadge>
          ) : null}
          {b.status === 'active' ? 'Live now' : when ? `Scheduled · ${new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(when)}` : 'Scheduled'}
          {!usable && ' — chat unavailable'}
        </span>
      </span>
    </label>
  )
}

function Check({ done, children, hint }: { done: boolean; children: ReactNode; hint?: string }) {
  return (
    <li className="flex items-start gap-3">
      {done ? <CircleCheckIcon aria-label="Done" className="mt-0.5 size-5 shrink-0 text-chart-1" /> : <CircleDashedIcon aria-label="Not yet" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />}
      <span className="grid gap-0.5">
        <span className={done ? '' : 'text-muted-foreground'}>{children}</span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </span>
    </li>
  )
}

/** The Lichess account the streamer proved is theirs: only its challenge starts the game. */
function LichessAccount({ username, loading, onRedirect }: { username: string | null; loading: boolean; onRedirect?: (url: string) => void }) {
  const verify = useLichessVerify()
  const notConfigured = verify.error instanceof ApiError && verify.error.status === 503
  const sentSomewhereElse = verify.isSuccess && new URL(verify.data).origin !== LICHESS_ORIGIN
  const start = () =>
    verify.mutate(undefined, {
      onSuccess: (url) => {
        // The server picks where we go; only ever go to Lichess.
        if (new URL(url).origin === LICHESS_ORIGIN) onRedirect?.(url)
      },
    })
  return (
    <Card className="gap-4 bg-secondary-background">
      <CardHeader>
        <CardTitle className="text-xl">Lichess account</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {loading ? (
          <div role="status" aria-label="Loading" className="h-10 animate-pulse rounded-base bg-track" />
        ) : (
          <ul aria-label="Lichess checks" className="m-0 grid list-none gap-3 p-0 text-sm">
            <Check done={Boolean(username)} hint={username ? `Account: ${username}` : 'Only a challenge from this account will start the game.'}>
              Your Lichess account is verified
            </Check>
          </ul>
        )}
        {notConfigured && (
          <Alert variant="warning">
            <AlertTitle>Lichess verification is not set up on this server</AlertTitle>
            <AlertDescription>Ask whoever runs this CrowdChess server to set LICHESS_REDIRECT_URI.</AlertDescription>
          </Alert>
        )}
        {verify.isError && !notConfigured && (
          <Alert variant="destructive">
            <AlertTitle>Could not start the verification</AlertTitle>
            <AlertDescription>{verify.error.message}</AlertDescription>
          </Alert>
        )}
        {sentSomewhereElse && (
          <Alert variant="destructive">
            <AlertTitle>Refused to open an unexpected address</AlertTitle>
            <AlertDescription>The server asked to send you somewhere other than Lichess, so nothing was opened.</AlertDescription>
          </Alert>
        )}
        {!loading &&
          (username ? (
            <button type="button" onClick={start} disabled={verify.isPending} className="w-fit text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
              Verify a different account
            </button>
          ) : (
            <Button className="w-fit font-semibold" onClick={start} disabled={verify.isPending}>
              {verify.isPending ? 'Opening Lichess…' : 'Verify with Lichess'}
            </Button>
          ))}
      </CardContent>
    </Card>
  )
}

/** What CrowdChess can already see of the connection, so a problem shows here before the game starts. */
function ChatConnection({ connected, channel, stream, onRedirect }: { connected: boolean; channel: string | null; stream: Broadcast | null; onRedirect?: (url: string) => void }) {
  const connect = useYoutubeConnect()
  const useDifferentAccount = () =>
    connect.mutate(undefined, {
      onSuccess: ({ redirectUrl }) => {
        if (new URL(redirectUrl).origin === GOOGLE_ORIGIN) onRedirect?.(redirectUrl)
      },
    })
  return (
    <Card className="gap-4 bg-secondary-background">
      <CardHeader>
        <CardTitle className="text-xl">Chat connection</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ul aria-label="Connection checks" className="m-0 grid list-none gap-3 p-0 text-sm">
          <Check done={connected} hint={connected && channel ? `Channel: ${channel}` : undefined} >
            Permission to read chat granted
          </Check>
          <Check done={Boolean(stream)} hint={stream ? undefined : 'Choose a stream'}>
            Stream found
          </Check>
          <Check done={Boolean(stream?.liveChatId)}>Live chat is turned on</Check>
        </ul>
        {connected && (
          <button type="button" onClick={useDifferentAccount} disabled={connect.isPending} className="w-fit text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
            Use a different account
          </button>
        )}
      </CardContent>
    </Card>
  )
}
