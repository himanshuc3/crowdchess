import { Button, Result } from 'antd'
import { Link } from 'react-router-dom'

export function NotFoundPage() {
  return (
    <Result
      status="404"
      title="Page not found"
      subTitle="There is nothing at this address."
      extra={
        <Link to="/setup">
          <Button type="primary">Go to setup</Button>
        </Link>
      }
    />
  )
}
