import { Suspense } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { SCORING_VERSION } from '../../shared/constants';
import { useConfig } from '../lib/config';
import { maskKey, getWorkspaceKey } from '../lib/workspace';
import { MenuBar, Taskbar, Win } from './win95/Chrome';
import { PixelIcon, type IconName } from './win95/PixelIcon';
import { FrisqLockup } from './win95/FrisqLockup';

const NAV: ReadonlyArray<{ to: string; label: string; icon: IconName; end: boolean }> = [
  { to: '/', label: 'Dashboard', icon: 'window', end: true },
  { to: '/local', label: 'Application Audit', icon: 'window', end: false },
  { to: '/local?view=projects', label: 'Projects', icon: 'folderOpen', end: true },
  { to: '/history', label: 'History', icon: 'history', end: false },
  { to: '/settings', label: 'Settings', icon: 'gear', end: false },
];

const MENUS = [
  { name: 'File', items: [{ label: 'New scan', to: '/?view=website' }, { label: 'Application audit', to: '/local?kind=online' }, { label: 'Scan history', to: '/history' }, { label: 'Settings', to: '/settings' }] },
  { name: 'View', items: [{ label: 'Blog', to: '/blog' }] },
  { name: 'Help', items: [{ label: 'Read the blog', to: '/blog' }] },
];

/** Window title for the current page, shown in the title bar and on the taskbar. */
function pageTitle(pathname: string): string {
  if (pathname.startsWith('/local/')) return 'Live Audit';
  if (pathname.startsWith('/scan/') && pathname.endsWith('/fix')) return 'Fix Studio';
  if (pathname.startsWith('/scan/')) return 'Scan report';
  if (pathname.startsWith('/compare/')) return 'Compare scans';
  const hit = NAV.find((n) => (n.end ? pathname === n.to : pathname.startsWith(n.to)));
  return hit ? hit.label : 'Not found';
}

function QuotaPill() {
  const { config, error } = useConfig();
  if (error && !config) {
    return <span className="w95-pill w95-sunk is-bad">Server unreachable</span>;
  }
  if (!config) {
    return (
      <span className="w95-pill w95-sunk" aria-hidden style={{ width: 130 }}>
        &nbsp;
      </span>
    );
  }
  const left = config.quota.remaining;
  return (
    <Link to="/settings" className="w95-pill w95-sunk" title="Free-tier daily scan budget">
      <span className={`tabular font-bold ${left === 0 ? 'text-bad' : left <= 3 ? 'text-warn' : ''}`}>{left}</span> scans left today
    </Link>
  );
}

function StatusBar() {
  const { config, error } = useConfig();
  const key = getWorkspaceKey();
  return (
    <footer className="w95-statusbar" aria-label="Status bar">
      <span className="w95-cell w95-sunk">
        <span className={`w95-led ${error && !config ? 'is-bad' : 'is-ok'}`} aria-hidden />
        {error && !config ? 'offline' : 'ready'}
      </span>
      <span className="w95-cell w95-sunk hidden sm:inline-flex">scoring v{SCORING_VERSION}</span>
      <span className="w95-cell w95-sunk hidden md:inline-flex">workspace {maskKey(key)} (this browser only)</span>
      <span className="w95-cell w95-sunk ml-auto tabular">{config ? `${config.quota.scansToday}/${config.quota.dailyLimit} scans today` : ''}</span>
    </footer>
  );
}

export function AppShell() {
  const location = useLocation();
  const title = location.pathname==='/local'&&new URLSearchParams(location.search).get('view')==='projects'?'Projects':pageTitle(location.pathname);
  return (
    <div className="w95">
      <a href="#content" className="w95-skip">
        Skip to content
      </a>
      <div className="w95-appwin">
        <Win title={`FRISQ – ${title}`} icon="frisk">
          <MenuBar menus={MENUS} />
          <nav aria-label="Main" className="w95-toolbar">
            {NAV.map((n) => {
              const projects = location.pathname === '/local' && new URLSearchParams(location.search).get('view') === 'projects';
              const active = n.to.includes('?') ? projects : n.to === '/local' ? location.pathname.startsWith('/local') && !projects : n.end ? location.pathname === n.to : location.pathname.startsWith(n.to);
              return <Link key={n.to} to={n.to} aria-current={active?'page':undefined} className={`w95-tool ${active?'is-active':''}`}><PixelIcon name={n.icon} size={22}/>{n.label}</Link>;
            })}
            <div className="w95-toolbar-end">
              <div className="w95-brand">
                <FrisqLockup />
              </div>
              <QuotaPill />
            </div>
          </nav>
          <main id="content" className="w95-client" tabIndex={-1}>
            <Suspense fallback={<div className="skeleton h-64 w-full" aria-label="Loading" role="status" />}>
              <div key={location.pathname + location.search}>
                <Outlet />
              </div>
            </Suspense>
          </main>
          <StatusBar />
        </Win>
      </div>
      <Taskbar>
        <Link to="/" className="w95-btn w95-task">
          <img src="/frisq-blue.png" alt="" width={18} height={18} className="w95-pixel" aria-hidden="true" />
          <span>FRISQ</span>
        </Link>
        <span className="w95-btn w95-task is-active is-current" aria-current="page">
          <PixelIcon name="window" size={18} />
          <span>{title}</span>
        </span>
      </Taskbar>
    </div>
  );
}
