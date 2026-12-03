import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PixelIcon, type IconName } from './PixelIcon';

/** Closes an open popup (menu, Start menu) on outside click or Escape. */
export function usePopup(): { open: boolean; setOpen: (v: boolean) => void; ref: React.RefObject<HTMLDivElement | null> } {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return { open, setOpen, ref };
}

export interface MenuItem {
  label: string;
  to?: string;
  run?: () => void;
}

export function Menu({ name, items }: { name: string; items: MenuItem[] }) {
  const { open, setOpen, ref } = usePopup();
  return (
    <div className="w95-menu" ref={ref}>
      <button type="button" className="w95-menu-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {name}
      </button>
      {open && (
        <ul className="w95-menu-list w95-raised">
          {items.map((it) => (
            <li key={it.label}>
              {it.to ? (
                <Link to={it.to} onClick={() => setOpen(false)}>
                  {it.label}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    it.run?.();
                  }}
                >
                  {it.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MenuBar({ menus }: { menus: Array<{ name: string; items: MenuItem[] }> }) {
  return (
    <div className="w95-menubar" aria-label="Menu">
      {menus.map((m) => (
        <Menu key={m.name} name={m.name} items={m.items} />
      ))}
    </div>
  );
}

/** A window: solid navy title bar, bevelled frame. Pass `controls` for working buttons; the default pair is decorative. */
export function Win({ title, icon, small, controls, children, className = '' }: { title: string; icon: IconName; small?: boolean; controls?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`w95-win ${className}`} aria-label={title}>
      <div className={`w95-title ${small ? 'is-small' : ''}`}>
        {icon === 'frisk' ? (
          <img src="/favicon.png" alt="" width={small ? 16 : 20} height={small ? 16 : 20} className="w95-pixel" aria-hidden="true" />
        ) : (
          <PixelIcon name={icon} size={small ? 16 : 20} />
        )}
        <span className="w95-title-text">{title}</span>
        {controls ?? (
          <span className="w95-ctl" aria-hidden="true">
            <span>_</span>
            <span>×</span>
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

export function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return <time dateTime={now.toISOString()}>{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>;
}

const START_LINKS: Array<{ to: string; label: string; icon: IconName }> = [
  { to: '/', label: 'Dashboard', icon: 'window' },
  { to: '/local', label: 'Local audit', icon: 'folderOpen' },
  { to: '/history', label: 'Scan history', icon: 'search' },
  { to: '/blog', label: 'Blog', icon: 'folderOpen' },
  { to: '/settings', label: 'Settings', icon: 'gear' },
];

/** The taskbar: Start menu, the caller's task buttons, and the notification area with a real clock. */
export function Taskbar({ children }: { children?: ReactNode }) {
  const { open, setOpen, ref } = usePopup();
  return (
    <div className="w95-taskbar" role="toolbar" aria-label="Taskbar">
      <div className="w95-start-wrap" ref={ref}>
        <button type="button" className="w95-btn w95-start" aria-expanded={open} onClick={() => setOpen(!open)}>
          <PixelIcon name="flag" size={20} />
          Start
        </button>
        {open && (
          <ul className="w95-start-list" aria-label="Start menu">
            {START_LINKS.map((l) => (
              <li key={l.to}>
                <Link to={l.to} onClick={() => setOpen(false)}>
                  <PixelIcon name={l.icon} size={24} />
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {children}
      <div className="w95-tray">
        <PixelIcon name="speaker" size={16} />
        <Clock />
      </div>
    </div>
  );
}
