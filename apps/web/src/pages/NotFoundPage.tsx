import { Link } from 'react-router-dom'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function NotFoundPage() {
  return (
    <div className="mx-auto mt-16 grid max-w-md gap-4 text-center">
      <p className="font-display text-7xl font-bold text-main">404</p>
      <h1 className="font-display text-3xl font-bold">Page not found</h1>
      <p className="text-muted-foreground">There is nothing at this address.</p>
      <Link to="/sessions" className={cn(buttonVariants({ size: 'lg' }), 'mx-auto font-semibold')}>
        Go to your sessions
      </Link>
    </div>
  )
}
