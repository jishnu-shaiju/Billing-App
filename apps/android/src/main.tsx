import { App as NativeApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import { LangProvider } from './lang'
import { nativePlatform } from './platform/native'
import { pressBack } from './back'
import { startTheme } from './theme'
import './app.css'

const platform = nativePlatform(Capacitor.isNativePlatform())

startTheme()
// The phone's back button and back gesture: the page on screen answers; when nothing can go back, the app steps aside.
if (Capacitor.isNativePlatform()) void NativeApp.addListener('backButton', () => { if (!pressBack()) void NativeApp.minimizeApp() })

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <LangProvider>
      <App platform={platform} />
    </LangProvider>
  </React.StrictMode>,
)
