import { Outlet } from 'react-router-dom'
import { AppHeader } from '@/components/AppHeader'
import { SiteFooter } from '@/components/SiteFooter'

/** The frame for screens built on the neobrutalism components: dark page, top bar, content, footer. */
export function NbLayout() {
  return (
    <div className="nb-root flex flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-[1180px] flex-1 px-6 pb-16">
        <Outlet />
      </main>
      <SiteFooter className="max-w-[1180px]" />
    </div>
  )
}
