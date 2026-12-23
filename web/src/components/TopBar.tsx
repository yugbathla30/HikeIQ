import { FolderOpen, Menu } from 'lucide-react';
import { useRef } from 'react';
import { Link, useLocation } from 'wouter';
import { useSettings, type Units } from '../lib/settings';
import { useOpener } from './Opener';
import { Segments } from './Segments';

const LINKS = [
  ['/', 'Routes'],
  ['/draw', 'Draw'],
  ['/compare', 'Compare'],
  ['/method', 'Method'],
] as const;

export function TopBar() {
  const [path] = useLocation();
  const [settings, update] = useSettings();
  const { browse, busy } = useOpener();
  const menu = useRef<HTMLDivElement>(null);

  const links = (
    <ul>
      {LINKS.map(([to, label]) => (
        <li key={to}>
          <Link href={to} aria-current={path === to ? 'page' : undefined} onClick={() => menu.current?.hidePopover?.()}>
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );
  const units = (name: string) => (
    <Segments<Units>
      name={name}
      legend="Units"
      hideLegend
      value={settings.units}
      onChange={(value) => update({ units: value })}
      options={[
        ['metric', 'km, m'],
        ['imperial', 'mi, ft'],
      ]}
    />
  );

  return (
    <header className="bar">
      <Link href="/" className="logo" aria-label="HikeIQ, start page">
        <svg viewBox="0 0 34 20" aria-hidden="true">
          <path d="M0 0h24l10 10-10 10H0z" fill="var(--sign)" />
          <path d="M5 15.5 9.6 8l3.2 4.8 2.4-3.4 4.2 6.1z" fill="var(--ink)" />
        </svg>
        HikeIQ
      </Link>
      <nav className="bar__links" aria-label="Main">
        {links}
      </nav>
      <div className="bar__units">{units('units-bar')}</div>
      {path !== '/' && (
        <button type="button" className="btn btn--primary bar__open" onClick={browse} disabled={!!busy}>
          <FolderOpen /> Open GPX
        </button>
      )}
      <button type="button" className="icon-button bar__menu" popoverTarget="menu" aria-label="Menu">
        <Menu />
      </button>
      <div id="menu" className="menu" popover="auto" ref={menu}>
        <nav aria-label="Menu">{links}</nav>
        {units('units-menu')}
      </div>
    </header>
  );
}
