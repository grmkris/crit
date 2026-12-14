import './styles.css'
import { Effect, Layer } from 'effect'
import { BrowserHost } from '@effect/ui/html'
import { App } from './App.ts'
import { defineRichQueryElement } from './ui/richQuery/richQueryElement.ts'

const root = document.getElementById('root')
if (root === null) throw new Error('Missing #root element')

defineRichQueryElement(window.customElements)
const Main = BrowserHost.mount(App, {}, root)
Layer.launch(Main).pipe(Effect.runFork)
