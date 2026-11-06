import { Alert, Button, Form, Input, InputNumber, Radio, Space, Switch, Typography } from 'antd'
import { buildCreateRequest, limits, LICHESS_USERNAME, MODES, type ModeConfigValues } from './config'

export interface ModeConfigProps {
  initial: ModeConfigValues
  onBack: () => void
  onSubmit: (values: ModeConfigValues) => void
}

/** Step 3: how viewers play. */
export function ModeConfig({ initial, onBack, onSubmit }: ModeConfigProps) {
  const [form] = Form.useForm<ModeConfigValues>()

  return (
    <Form<ModeConfigValues>
      form={form}
      layout="vertical"
      initialValues={initial}
      requiredMark={false}
      onFinish={(values) => {
        try {
          buildCreateRequest(values, null) // the same check the server will make
        } catch {
          return form.setFields([{ name: 'roundDurationSeconds', errors: ['Some of these settings are not valid'] }])
        }
        onSubmit(values)
      }}
      style={{ maxWidth: 560 }}
    >
      <Form.Item name="mode" label="Game mode">
        <Radio.Group style={{ display: 'grid', gap: 8 }}>
          {MODES.map((m) => (
            <Radio key={m.value} value={m.value} disabled={!m.available}>
              <strong>{m.label}</strong>
              {!m.available && <Typography.Text type="secondary"> — not available yet</Typography.Text>}
              <div>
                <Typography.Text type="secondary">{m.description}</Typography.Text>
              </div>
            </Radio>
          ))}
        </Radio.Group>
      </Form.Item>

      <Form.Item
        name="streamerLichessUsername"
        label="Your Lichess username"
        extra="Only a challenge from this account will be accepted."
        rules={[
          { required: true, message: 'Enter your Lichess username' },
          { pattern: LICHESS_USERNAME, message: 'Use 2 to 20 letters, digits, underscores or hyphens' },
        ]}
      >
        <Input placeholder="e.g. magnus_c" autoComplete="off" spellCheck={false} />
      </Form.Item>

      <Space size={24} wrap align="start">
        <Form.Item
          name="roundDurationSeconds"
          label="Round length (seconds)"
          extra="How long viewers have to propose a move."
          rules={[
            { required: true, message: 'Enter a number of seconds' },
            { type: 'number', min: limits.roundDurationSeconds.min, max: limits.roundDurationSeconds.max, message: `Between ${limits.roundDurationSeconds.min} and ${limits.roundDurationSeconds.max}` },
          ]}
        >
          <InputNumber precision={0} style={{ width: 140 }} />
        </Form.Item>
        <Form.Item
          name="gracePeriodSeconds"
          label="Extra time if nobody answers (seconds)"
          extra="Added once, only when no move was proposed."
          rules={[
            { required: true, message: 'Enter a number of seconds' },
            { type: 'number', min: limits.gracePeriodSeconds.min, max: limits.gracePeriodSeconds.max, message: `Between ${limits.gracePeriodSeconds.min} and ${limits.gracePeriodSeconds.max}` },
          ]}
        >
          <InputNumber precision={0} style={{ width: 140 }} />
        </Form.Item>
      </Space>

      <Form.Item name="tieBreak" label="If moves are tied">
        <Radio.Group>
          <Radio value="RANDOM">Pick one at random</Radio>
          <Radio value="DETERMINISTIC">Pick the one proposed first</Radio>
        </Radio.Group>
      </Form.Item>

      <Form.Item name="endIfNoProposals" label="If nobody proposes a move, even after the extra time" valuePropName="checked">
        <Switch checkedChildren="End session" unCheckedChildren="Bot plays" aria-label="End the session if nobody proposes a move" />
      </Form.Item>
      <Form.Item noStyle shouldUpdate={(a, b) => a.endIfNoProposals !== b.endIfNoProposals}>
        {({ getFieldValue }) => (
          <Typography.Paragraph type="secondary" style={{ marginTop: -16 }}>
            {getFieldValue('endIfNoProposals') ? 'The session ends and the game on Lichess is abandoned.' : 'CrowdChess plays a move of its own so the game goes on.'}
          </Typography.Paragraph>
        )}
      </Form.Item>

      <Form.Item
        name="maxCandidatesPerRound"
        label="Most different moves in a round"
        extra="Keeps the list readable when chat is busy."
        rules={[
          { required: true, message: 'Enter a number' },
          { type: 'number', min: limits.maxCandidatesPerRound.min, max: limits.maxCandidatesPerRound.max, message: `Between ${limits.maxCandidatesPerRound.min} and ${limits.maxCandidatesPerRound.max}` },
        ]}
      >
        <InputNumber precision={0} style={{ width: 140 }} />
      </Form.Item>

      <Space wrap>
        <Button onClick={onBack}>Back</Button>
        <Button type="primary" htmlType="submit">
          Continue
        </Button>
      </Space>
      <Alert style={{ marginTop: 16 }} type="info" showIcon message="These settings cannot be changed once the session starts." />
    </Form>
  )
}
