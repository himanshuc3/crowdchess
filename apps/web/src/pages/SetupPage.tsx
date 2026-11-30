import type { Broadcast } from '@crowdchess/contracts'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Stepper } from '@/components/Stepper'
import { Card } from '@/components/ui/card'
import { buttonVariants } from '@/components/ui/button'
import { useMe } from '@/hooks/useApi'
import { cn } from '@/lib/utils'
import { defaultConfig, type ModeConfigValues } from '@/setup/config'
import { ConfigureStep } from '@/setup/ConfigureStep'
import { ConnectStep } from '@/setup/ConnectStep'
import { ReviewStep } from '@/setup/ReviewStep'

type Step = 0 | 1 | 2

/** Connect the stream → configure how viewers play → review and start. */
export function SetupPage() {
  const navigate = useNavigate()
  const me = useMe()
  const [step, setStep] = useState<Step>(0)
  const [broadcast, setBroadcast] = useState<Broadcast | null>(null)
  const [config, setConfig] = useState<ModeConfigValues>(defaultConfig)

  if (me.isSuccess && me.data === null) {
    return (
      <Card className="mx-auto mt-8 max-w-xl items-start gap-4 bg-secondary-background px-6">
        <h1 className="font-display text-2xl font-bold">Sign in to start a session</h1>
        <p className="text-muted-foreground">You need to be signed in to connect your stream and set up a game.</p>
        <Link to="/" className={cn(buttonVariants({ size: 'lg' }), 'font-semibold')}>
          Go to the home page
        </Link>
      </Card>
    )
  }

  return (
    <div className="mx-auto grid max-w-[1040px] gap-8 pt-4">
      <div className="grid gap-5">
        <div>
          <p className="text-sm text-muted-foreground">No session running</p>
          <h1 className="mt-1 font-display text-4xl font-bold tracking-tight md:text-5xl">Start a new session</h1>
        </div>
        <Stepper steps={['Connect stream', 'Configure', 'Start']} current={step} />
      </div>

      {step === 0 && <ConnectStep value={broadcast} onChange={setBroadcast} onContinue={() => setStep(1)} onSkip={() => {
        setBroadcast(null)
        setStep(1)
      }} />}
      {step === 1 && <ConfigureStep initial={config} onBack={() => setStep(0)} onSubmit={(values) => {
        setConfig(values)
        setStep(2)
      }} />}
      {step === 2 && <ReviewStep config={config} broadcast={broadcast} onBack={() => setStep(1)} onEdit={() => setStep(1)} onDone={(id) => navigate(`/dashboard/${id}`)} />}
    </div>
  )
}
