import { Outlet } from 'react-router-dom'
import { AppHeader } from '@/components/AppHeader'

/** The frame for screens built on the neobrutalism components: dark page, top bar, content. */
export function NbLayout() {
  return (
    <div className="nb-root">
      <AppHeader />
      <main className="mx-auto w-full max-w-[1180px] px-6 pb-16">
        <Outlet />
      </main>
    </div>
  )
}
