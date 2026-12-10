import { Link, useNavigate } from 'react-router-dom'
import { Brand } from '@/components/BrandMark'
import { GithubLink } from '@/components/GithubLink'
import { Button } from '@/components/ui/button'
import { useLogout, useMe } from '@/hooks/useApi'

/** The top bar of the signed-in screens: the brand, the repository, and who is signed in with a way to sign out. */
export function AppHeader() {
  const me = useMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const name = me.data?.displayName

  return (
    <header className="mx-auto flex w-full max-w-[1180px] flex-wrap items-center justify-between gap-4 px-6 py-5">
      <Link to="/" aria-label="CrowdChess home">
        <Brand />
      </Link>
      <div className="flex items-center gap-3">
        {name && (
          <div data-testid="account" className="flex items-center gap-3">
            <span aria-hidden="true" className="grid size-9 place-items-center rounded-full border-(length:--border-width) border-border bg-secondary-background text-sm font-bold">
              {name.trim().charAt(0).toUpperCase() || '?'}
            </span>
            <span className="hidden max-w-48 truncate text-sm sm:inline">{name}</span>
            <Button variant="neutral" size="sm" disabled={logout.isPending} onClick={() => logout.mutate(undefined, { onSuccess: () => navigate('/') })}>
              Sign out
            </Button>
          </div>
        )}
        <GithubLink />
      </div>
    </header>
  )
}
