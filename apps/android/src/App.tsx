import { useCallback, useEffect, useState } from 'react'
import type { SignedInUser } from '@shop/data'
import { useLang } from './lang'
import { openShop, type Shop } from './platform/boot'
import { Home } from './screens/Home'
import { Setup } from './screens/Setup'
import { SignIn } from './screens/SignIn'

type Stage = { at: 'starting' } | { at: 'failed'; message: string } | { at: 'setup'; shop: Shop } | { at: 'signin'; shop: Shop } | { at: 'home'; shop: Shop; user: SignedInUser }

export function App() {
  const { t } = useLang()
  const [stage, setStage] = useState<Stage>({ at: 'starting' })

  const start = useCallback(async () => {
    setStage({ at: 'starting' })
    try {
      const shop = await openShop()
      setStage({ at: (await shop.users.needsSetup()) ? 'setup' : 'signin', shop })
    } catch (problem) {
      setStage({ at: 'failed', message: problem instanceof Error ? problem.message : String(problem) })
    }
  }, [])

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
  if (stage.at === 'setup') return <Setup shop={stage.shop} onDone={(user) => setStage({ at: 'home', shop: stage.shop, user })} />
  if (stage.at === 'signin') return <SignIn shop={stage.shop} onDone={(user) => setStage({ at: 'home', shop: stage.shop, user })} />
  return <Home shop={stage.shop} user={stage.user} onSignOut={() => setStage({ at: 'signin', shop: stage.shop })} />
}
