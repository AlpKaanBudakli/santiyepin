import { Component, useEffect, useState, type ReactNode } from 'react'
import { UnitScreen } from './UnitScreen'
import { Home } from './Home'
import { PinListScreen } from './PinList'
import { SheetScreen } from './SheetScreen'

class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null }
  static getDerivedStateFromError(err: Error) {
    return { err }
  }
  render() {
    if (!this.state.err) return this.props.children
    return (
      <div className="fatal">
        <h2>Bir şeyler ters gitti</h2>
        <p>Verilerin cihazda duruyor, kaybolmadı. Ana ekrana dönmeyi dene.</p>
        <pre>{this.state.err.message}</pre>
        <button
          className="btn primary"
          onClick={() => {
            location.hash = '#/'
            this.setState({ err: null })
          }}
        >
          Ana ekrana dön
        </button>
      </div>
    )
  }
}

type Route =
  | { name: 'home' }
  | { name: 'unit'; id: string }
  | { name: 'sheet'; id: string; pin: string | null }
  | { name: 'list'; id: string; filter: string }

function parse(hash: string): Route {
  const m = hash.match(/^#\/(u|s|e)\/([\w-]+)(?:\/([\w-]+))?/)
  if (m?.[1] === 's') return { name: 'sheet', id: m[2], pin: m[3] ?? null }
  if (m?.[1] === 'u') return { name: 'unit', id: m[2] }
  if (m?.[1] === 'e') return { name: 'list', id: m[2], filter: m[3] ?? 'kirmizi' }
  return { name: 'home' }
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parse(location.hash))
  useEffect(() => {
    const on = () => setRoute(parse(location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return (
    <ErrorBoundary key={location.hash}>
      {route.name === 'sheet' ? (
        <SheetScreen sheetId={route.id} pinId={route.pin} />
      ) : route.name === 'unit' ? (
        <UnitScreen unitId={route.id} />
      ) : route.name === 'list' ? (
        <PinListScreen projectId={route.id} filter={route.filter} />
      ) : (
        <Home />
      )}
    </ErrorBoundary>
  )
}
