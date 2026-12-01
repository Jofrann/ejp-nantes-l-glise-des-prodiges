import React, {createContext, useContext, useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {Link, useLocation} from 'react-router-dom';
import {Menu, X, LogOut} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {isAdmin, hasRole, hasBadge} from '@/lib/permissions';
import './assignedShell.css';

const SidebarSlot = createContext(null);
export function WorkspaceTabs({children}) {
  const host = useContext(SidebarSlot);
  return host ? createPortal(children, host) : null;
}

export const pilot = '/app/responsabilites/fij-pilote';
export const coord = '/app/responsabilites/fij-coordination';
export const governance = '/app/pilotage';
export const management = [['/app/annuaire','Annuaire'], ['/app/departements','Ministères'], ['/app/admin','Administration']];

export default function AssignedShell({user, access, children}) {
  const [host,setHost] = useState(null);
  const [expanded,setExpanded] = useState(false);
  const {pathname,search} = useLocation();
  const admin = isAdmin(user);
  const authority = hasRole(user,'bergere') || hasBadge(user,'BERGERE');
  const spaces = [];
  if (admin || access.pilot) spaces.push([pilot,'Pilotes et piliers FIJ']);
  if (admin || access.coordination) spaces.push([coord,'Coordination FIJ']);
  if (admin || access.governance) {
    if (admin || !authority) spaces.push([governance+'?espace=bureau','Bureau N2']);
    if (admin || authority) spaces.push([governance+'?espace=autorite','Autorité N1']);
  }
  const active = ([to]) => {
    if (to.startsWith(governance)) {
      const mode = new URLSearchParams(search).get('espace') || (admin || authority ? 'autorite' : 'bureau');
      return pathname === governance && to.endsWith(mode);
    }
    return pathname === to || pathname.startsWith(to+'/');
  };
  const current = [...spaces,...management].find(active);
  useEffect(()=>setExpanded(false),[pathname,search]);
  const links = rows => rows.map(row=><Link key={row[0]} to={row[0]} aria-current={active(row)?'page':undefined}>{row[1]}</Link>);
  return <div className="assigned-shell"><header className="assigned-head"><img src="/brand/ejp-logo.png" alt=""/><div>EJP Nantes<small>Familles d’impact · Gouvernance</small></div><button aria-controls="assigned-sidebar" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?<X/>:<Menu/>} Menu</button></header>
    <aside id="assigned-sidebar" className={expanded?'expanded':''} onClick={e=>{if(e.target.closest('a, nav button'))setExpanded(false)}}>
      {spaces.length>1 && <><small>Mes espaces</small><nav>{links(spaces)}</nav></>}
      {spaces.some(active) && <small>{current?.[1]}</small>}
      <div ref={setHost}/>
      {admin && <><small>Gestion</small><nav>{links(management)}</nav></>}
      <button className="assigned-exit" onClick={()=>base44.auth.logout('/')}><LogOut size={16}/> Déconnexion</button>
    </aside><main className="assigned-body"><SidebarSlot.Provider value={host}>{children}</SidebarSlot.Provider></main></div>;
}
