import { Component, useEffect, useState, type ReactNode } from 'react'
import { UnitScreen } from './UnitScreen'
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

type Route = { name: 'unit'; id: string | null } | { name: 'sheet'; id: string }

function parse(hash: string): Route {
  const m = hash.match(/^#\/(u|s)\/([\w-]+)/)
  if (m?.[1] === 's') return { name: 'sheet', id: m[2] }
  if (m?.[1] === 'u') return { name: 'unit', id: m[2] }
  return { name: 'unit', id: null }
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
      {route.name === 'sheet' ? <SheetScreen sheetId={route.id} /> : <UnitScreen unitId={route.id} />}
    </ErrorBoundary>
  )
}
