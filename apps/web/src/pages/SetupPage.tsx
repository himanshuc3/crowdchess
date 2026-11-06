import type { Broadcast } from '@crowdchess/contracts'
import { Alert, Button, Card, Form, Input, Steps, Typography } from 'antd'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { useMe } from '../hooks/useApi'
import { BroadcastSelect } from '../setup/BroadcastSelect'
import { defaultConfig, type ModeConfigValues } from '../setup/config'
import { ModeConfig } from '../setup/ModeConfig'
import { SessionCreate } from '../setup/SessionCreate'
import { YouTubeConnect } from '../setup/YouTubeConnect'

const SessionIdSchema = z.string().trim().uuid('That is not a session id')

type Step = 0 | 1 | 2 | 3

/** Connect YouTube → choose a broadcast → pick a mode → create and start. */
export function SetupPage() {
  const navigate = useNavigate()
  const me = useMe()
  const [step, setStep] = useState<Step>(0)
  const [broadcast, setBroadcast] = useState<Broadcast | null>(null)
  const [config, setConfig] = useState<ModeConfigValues>(defaultConfig)
  const [skippedYoutube, setSkippedYoutube] = useState(false)
  const [idForm] = Form.useForm<{ sessionId: string }>()

  const signedOut = me.isSuccess && me.data === null

  // Without YouTube there is no broadcast to choose.
  const afterConnect = (skip: boolean) => {
    setSkippedYoutube(skip)
    if (skip) setBroadcast(null)
    setStep(skip ? 2 : 1)
  }

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      <div>
        <Typography.Title level={2} style={{ marginBottom: 4 }}>
          Set up a session
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
          Connect your channel, choose the broadcast your viewers are in, and pick how they play.
        </Typography.Paragraph>
      </div>

      {signedOut && <Alert type="warning" showIcon message="You are not signed in" description="Sign in to set up a session." />}

      <Card>
        <Steps
          current={step}
          size="small"
          items={[
            { title: 'Connect YouTube' },
            { title: 'Choose a broadcast', status: skippedYoutube ? 'wait' : undefined },
            { title: 'Pick a mode' },
            { title: 'Start' },
          ]}
          style={{ marginBottom: 32 }}
        />

        {step === 0 && <YouTubeConnect onContinue={() => afterConnect(false)} onSkip={() => afterConnect(true)} />}
        {step === 1 && (
          <BroadcastSelect
            value={broadcast}
            onChange={setBroadcast}
            onBack={() => setStep(0)}
            onReconnect={() => setStep(0)}
            onNext={() => setStep(2)}
          />
        )}
        {step === 2 && (
          <ModeConfig
            initial={config}
            onBack={() => setStep(skippedYoutube ? 0 : 1)}
            onSubmit={(values) => {
              setConfig(values)
              setStep(3)
            }}
          />
        )}
        {step === 3 && (
          <SessionCreate config={config} broadcast={broadcast} onBack={() => setStep(2)} onDone={(id) => navigate(`/dashboard/${id}`)} />
        )}
      </Card>

      <Card title="Already created a session?">
        <Form form={idForm} layout="inline" onFinish={({ sessionId }) => navigate(`/dashboard/${sessionId.trim()}`)} style={{ rowGap: 12 }}>
          <Form.Item
            name="sessionId"
            rules={[
              { required: true, message: 'Enter a session id' },
              {
                validator: async (_, value: string) => {
                  const result = SessionIdSchema.safeParse(value ?? '')
                  if (!result.success) throw new Error(result.error.issues[0].message)
                },
              },
            ]}
            style={{ flex: '1 1 320px', minWidth: 0 }}
          >
            <Input placeholder="Session id" aria-label="Session id" autoComplete="off" spellCheck={false} />
          </Form.Item>
          <Button htmlType="submit">Open dashboard</Button>
        </Form>
      </Card>
    </div>
  )
}
