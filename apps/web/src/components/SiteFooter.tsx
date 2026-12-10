import { KiroIcon } from '@/components/KiroIcon'
import { cn } from '@/lib/utils'

export const AUTHOR_URL = 'https://himanshusb.in'

/** The bottom line of every page: who made CrowdChess, and with what. */
export function SiteFooter({ className }: { className?: string }) {
  return (
    <footer className={cn('mx-auto flex w-full items-center justify-center gap-1.5 px-6 py-8 text-sm text-muted-foreground', className)}>
      <span>Made with</span>
      <KiroIcon className="size-5" />
      <span>
        by{' '}
        <a href={AUTHOR_URL} target="_blank" rel="noreferrer" className="font-semibold text-foreground underline underline-offset-4 hover:text-main">
          Himanshu
        </a>
      </span>
    </footer>
  )
}
