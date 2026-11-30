import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { DEV_LOGIN_ENABLED, DEV_LOGIN_NAME } from '@/auth/dev-login'
import { Brand } from '@/components/BrandMark'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { GoogleIcon } from '@/home/GoogleIcon'
import { HeroBoard } from '@/home/HeroBoard'
import { useDevLogin, useMe } from '@/hooks/useApi'
import { readLastSession } from '@/hooks/useLastSession'

const STEPS = [
  { number: '01', title: 'Sign in with Google', text: 'Use the account that owns your YouTube channel.' },
  { number: '02', title: 'Connect your stream', text: 'Pick a live or scheduled stream so we can read its chat.' },
  { number: '03', title: 'Set the rules, start playing', text: 'Choose your side, who can vote and how long voting stays open.' },
]

/** The signed-out front page: what CrowdChess does, and the way in. */
export function HomePage() {
  const navigate = useNavigate()
  const me = useMe()
  const login = useDevLogin()
  const [unavailable, setUnavailable] = useState(false)
  const signedIn = Boolean(me.data)
  const lastSession = readLastSession() // the dashboard of the session last opened on this device, if any

  const start = async () => {
    if (signedIn) return navigate('/setup')
    if (!DEV_LOGIN_ENABLED) return setUnavailable(true)
    await login.mutateAsync(DEV_LOGIN_NAME)
    navigate('/setup')
  }

  return (
    <div className="nb-root">
      <header className="mx-auto flex w-full max-w-[1280px] items-center justify-between px-6 py-5 md:px-10">
        <Brand />
        {/* Signed out: the way in. Signed in: back to the dashboard, if there is one to go back to. */}
        {!signedIn ? (
          <Button variant="neutral" size="lg" className="font-semibold" onClick={start} disabled={login.isPending}>
            Sign in
          </Button>
        ) : (
          lastSession && (
            <Button variant="neutral" size="lg" className="font-semibold" onClick={() => navigate(`/dashboard/${lastSession}`)}>
              Open dashboard
            </Button>
          )
        )}
      </header>

      <main className="mx-auto w-full max-w-[1280px] px-6 pb-16 md:px-10">
        <section className="grid items-center gap-12 py-10 lg:grid-cols-2 lg:gap-16 lg:py-16">
          <div className="max-w-xl">
            <p className="mb-6 text-sm font-semibold uppercase tracking-[0.12em] text-main">For YouTube streamers</p>
            <h1 className="text-5xl leading-[1.05] tracking-tight md:text-7xl">Let your chat make the moves.</h1>
            <p className="mt-8 max-w-[34rem] text-lg leading-relaxed text-muted-foreground">
              Connect your stream and every viewer votes on the next move. You play one side. Your chat plays the other.
            </p>
            <Button size="lg" variant="neutral" className="mt-10 h-14 bg-light px-7 text-base font-semibold text-light-foreground" onClick={start} disabled={login.isPending}>
              <GoogleIcon className="size-5" />
              {signedIn ? 'Start a session' : 'Continue with Google'}
            </Button>
            {unavailable && (
              <p role="status" className="mt-4 text-sm text-main">
                Google sign-in is not available on this server yet.
              </p>
            )}
            <p className="mt-5 max-w-md text-sm leading-relaxed text-muted-foreground">
              CrowdChess reads your live chat to count votes. You choose which stream to connect after signing in.
            </p>
          </div>

          <HeroBoard />
        </section>

        <section aria-label="How it works" className="grid gap-5 md:grid-cols-3">
          {STEPS.map((step) => (
            <Card key={step.number} className="gap-2 bg-secondary-background">
              <CardContent>
                <p className="text-sm font-semibold text-main">{step.number}</p>
                <h2 className="mt-2 text-base font-semibold">{step.title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{step.text}</p>
              </CardContent>
            </Card>
          ))}
        </section>
      </main>
    </div>
  )
}
