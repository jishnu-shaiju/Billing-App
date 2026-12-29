import { useCallback, useEffect, useState } from 'react'
import type { SignedInUser } from '@shop/data'
import { useLang } from './lang'
import { openShop, type Shop } from './platform/boot'
import type { Platform } from './platform/types'
import { Main } from './screens/Main'
import { Setup, setupPending } from './screens/Setup'
import { SignIn } from './screens/SignIn'

type Stage =
  | { at: 'starting' }
  | { at: 'failed'; message: string }
  | { at: 'setup'; shop: Shop; user: SignedInUser | null }
  | { at: 'signin'; shop: Shop }
  | { at: 'main'; shop: Shop; user: SignedInUser }

export function App({ platform }: { platform: Platform }) {
  const { t } = useLang()
  const [stage, setStage] = useState<Stage>({ at: 'starting' })

  const start = useCallback(async () => {
    setStage({ at: 'starting' })
    try {
      const shop = await openShop(platform)
      setStage((await shop.users.needsSetup()) ? { at: 'setup', shop, user: null } : { at: 'signin', shop })
    } catch (problem) {
      setStage({ at: 'failed', message: problem instanceof Error ? problem.message : String(problem) })
    }
  }, [platform])

  useEffect(() => {
    void start()
  }, [start])

  if (stage.at === 'starting') return <main className="page narrow center"><p>{t('Starting…')}</p></main>
  if (stage.at === 'failed') {
    return (
      <main className="page narrow center">
        <p className="error" role="alert">{t('The app could not open its data.')}</p>
        <p className="hint">{stage.message}</p>
        <button className="primary" type="button" onClick={() => void start()}>{t('Try again')}</button>
      </main>
    )
  }
  const { shop } = stage
  if (stage.at === 'setup') return <Setup shop={shop} resumeAs={stage.user} onDone={(user) => setStage({ at: 'main', shop, user })} />
  if (stage.at === 'signin') {
    // An owner who closed the app in the middle of the first set-up carries on where they stopped.
    return <SignIn shop={shop} onDone={(user) => setStage(user.role === 'Admin' && setupPending() ? { at: 'setup', shop, user } : { at: 'main', shop, user })} />
  }
  return <Main shop={shop} user={stage.user} onSignOut={() => setStage({ at: 'signin', shop })} onUser={(user) => setStage({ at: 'main', shop, user })} />
}
