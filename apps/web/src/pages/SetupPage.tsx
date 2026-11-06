import { Alert, Button, Card, Form, Input, Steps, Typography } from 'antd'
import { useNavigate } from 'react-router-dom'
import { z } from 'zod'

const SessionIdSchema = z.string().trim().uuid('That is not a session id')

/** The setup flow (connect YouTube, pick a broadcast, choose a mode) arrives with Task 17. */
export function SetupPage() {
  const navigate = useNavigate()
  const [form] = Form.useForm<{ sessionId: string }>()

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

      <Card>
        <Steps
          current={0}
          items={[
            { title: 'Connect YouTube', description: 'Link your channel' },
            { title: 'Choose a broadcast', description: 'Where the chat is' },
            { title: 'Pick a mode', description: 'How viewers play' },
            { title: 'Start', description: 'Challenge the bot' },
          ]}
        />
        <Alert style={{ marginTop: 24 }} type="info" showIcon message="These steps are not available yet." description="Until they are, you can open a session you already created by its id." />
      </Card>

      <Card title="Open a session">
        <Form
          form={form}
          layout="inline"
          onFinish={({ sessionId }) => navigate(`/dashboard/${sessionId.trim()}`)}
          style={{ rowGap: 12 }}
        >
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
          <Button type="primary" htmlType="submit">
            Open dashboard
          </Button>
        </Form>
      </Card>
    </div>
  )
}
