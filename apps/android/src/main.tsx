import { Capacitor } from '@capacitor/core'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import { LangProvider } from './lang'
import { nativePlatform } from './platform/native'
import './app.css'

const platform = nativePlatform(Capacitor.isNativePlatform())

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <LangProvider>
      <App platform={platform} />
    </LangProvider>
  </React.StrictMode>,
)
