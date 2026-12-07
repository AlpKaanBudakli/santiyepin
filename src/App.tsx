import { Component, useEffect, useState, type ReactNode } from 'react'
import { UnitScreen } from './UnitScreen'
import { Home } from './Home'
import { PinListScreen } from './PinList'
import { SubsScreen } from './Subs'
import { TableScreen } from './Table'
import { SheetScreen } from './SheetScreen'
import { ShareScreen } from './Share'
import { Login, NewPassword } from './Login'
import { useSync } from './sync'
import { LinkScreen } from './LinkScreen'
import { FilesScreen } from './Files'
import { ReaderScreen } from './Reader'
import { TasksScreen } from './Tasks'
import { CalculatorScreen } from './Calculator'
import { TrashScreen } from './Trash'
import { BottomNav, MoreScreen, SideNav, TreeScreen, type SideKey, type TabKey } from './Shell'
import { AskHost } from './Ask'
import { TourHost } from './Tour'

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
  | { name: 'unit'; id: string; tab: string | null }
  | { name: 'sheet'; id: string; pin: string | null }
  | { name: 'list'; id: string; filter: string; sub: string | null }
  | { name: 'subs' }
  | { name: 'table'; id: string }
  | { name: 'share' }
  | { name: 'link'; token: string }
  | { name: 'files'; project: string; folder: string | null }
  | { name: 'tree' }
  | { name: 'tasks' }
  | { name: 'calc' }
  | { name: 'trash' }
  | { name: 'more' }
  | { name: 'reader'; doc: string; page: number | null }

function parse(hash: string): Route {
  if (/^#\/t\b/.test(hash)) return { name: 'subs' }
  if (/^#\/y\b/.test(hash)) return { name: 'tree' }
  if (/^#\/is\b/.test(hash)) return { name: 'tasks' }
  if (/^#\/hesap\b/.test(hash)) return { name: 'calc' }
  if (/^#\/cop\b/.test(hash)) return { name: 'trash' }
  if (/^#\/m\b/.test(hash)) return { name: 'more' }
  if (/^#\/paylasim\b/.test(hash)) return { name: 'share' }
  const lk = hash.match(/^#\/l\/([\w-]+)/)
  if (lk) return { name: 'link', token: lk[1] }
  const d = hash.match(/^#\/d\/([\w-]+)(?:\/([\w-]+))?/)
  if (d) return { name: 'files', project: d[1], folder: d[2] ?? null }
  const r = hash.match(/^#\/r\/([\w-]+)(?:\/(\d+))?/)
  if (r) return { name: 'reader', doc: r[1], page: r[2] ? Number(r[2]) : null }
  const x = hash.match(/^#\/x\/([\w-]+)/)
  if (x) return { name: 'table', id: x[1] }
  const m = hash.match(/^#\/(u|s|e)\/([\w-]+)(?:\/([\w-]+))?(?:\/([\w-]+))?/)
  if (m?.[1] === 's') return { name: 'sheet', id: m[2], pin: m[3] ?? null }
  if (m?.[1] === 'u') return { name: 'unit', id: m[2], tab: m[3] ?? null }
  if (m?.[1] === 'e') return { name: 'list', id: m[2], filter: m[3] ?? 'acik', sub: m[4] ?? null }
  return { name: 'home' }
}

export function App() {
  const sync = useSync()
  const [route, setRoute] = useState<Route>(() => parse(location.hash))
  useEffect(() => {
    const on = () => setRoute(parse(location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  if (route.name === 'link') return <LinkScreen token={route.token} />
  if (!sync.ready) return <div className="center-msg">ŞantiyePin açılıyor…</div>
  if (sync.recovery) return <NewPassword />
  if (!sync.session && !sync.guest) return <Login />
  const navFor: Partial<Record<Route['name'], TabKey>> = { calc: 'daha', trash: 'daha', tasks: 'daha', unit: 'yapi', list: 'eksik', files: 'dosya', subs: 'daha', table: 'daha', share: 'daha' }
  const nav = navFor[route.name]
  const screen = (
    <ErrorBoundary key={location.hash}>
      {route.name === 'tree' ? (
        <TreeScreen />
      ) : route.name === 'tasks' ? (
        <TasksScreen />
      ) : route.name === 'calc' ? (
        <CalculatorScreen />
      ) : route.name === 'trash' ? (
        <TrashScreen />
      ) : route.name === 'more' ? (
        <MoreScreen />
      ) : route.name === 'files' ? (
        <FilesScreen projectId={route.project} folderId={route.folder} />
      ) : route.name === 'reader' ? (
        <ReaderScreen docId={route.doc} page={route.page} />
      ) : route.name === 'share' ? (
        <ShareScreen />
      ) : route.name === 'sheet' ? (
        <SheetScreen sheetId={route.id} pinId={route.pin} />
      ) : route.name === 'unit' ? (
        <UnitScreen unitId={route.id} initialTab={route.tab} />
      ) : route.name === 'list' ? (
        <PinListScreen projectId={route.id} filter={route.filter} sub={route.sub} />
      ) : route.name === 'table' ? (
        <TableScreen rootId={route.id} />
      ) : route.name === 'subs' ? (
        <SubsScreen />
      ) : (
        <Home />
      )}
      <AskHost />
      <TourHost auto />
    </ErrorBoundary>
  )
  const body = nav ? (
    <div className="has-nav">
      {screen}
      <BottomNav active={nav} />
    </div>
  ) : (
    screen
  )
  // Plan ve PDF okuyucu tam ekran; diğer her şey masaüstünde kenar menüyle
  if (route.name === 'sheet' || route.name === 'reader') return body
  const sideFor: Partial<Record<Route['name'], SideKey>> = { calc: 'hesap', trash: 'cop', tasks: 'is', home: 'ozet', tree: 'yapi', unit: 'yapi', list: 'eksik', files: 'dosya', subs: 'taseron', table: 'tablo', share: 'paylasim', more: 'daha' }
  return (
    <div className="app-frame">
      <SideNav active={sideFor[route.name] ?? null} />
      <div className="app-main">{body}</div>
    </div>
  )
}
