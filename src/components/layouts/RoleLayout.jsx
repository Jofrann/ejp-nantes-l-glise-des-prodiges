import React, { useEffect, useState } from 'react';
import { Outlet, Navigate, Link, useLocation } from 'react-router-dom';
import { base44 } from '@/api/base44Client';
import AssignedShell, {pilot,coord,governance,management} from './AssignedShell';
import GovernanceWorkspace from '../governance/GovernanceWorkspace';
import { isAuthConfigured } from '@/lib/ejpAuth';
import { isAdmin, isBureauLike } from '@/lib/permissions';

function NoAssignedWorkspace() {
  return <main className="min-h-screen bg-[#f6f7f6] text-[#192f41] grid place-items-center px-6">
    <section className="max-w-lg rounded-3xl border border-[#e4e8e3] bg-white p-8 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-[.18em] text-[#926723]">Espace serviteur EJP</p>
      <h1 className="mt-3 font-heading text-2xl">Aucun espace ne vous est attribué</h1>
      <p className="mt-3 text-sm leading-6 text-slate-600">Votre compte n’a pas encore de responsabilité active dans les Familles d’Impact, la coordination, le Bureau ou l’Autorité. Contactez l’administrateur pour configurer vos accès.</p>
      <div className="mt-6 flex items-center gap-4"><Link className="text-sm font-medium text-[#76551e] underline" to="/">Retour au site public</Link><button className="text-sm text-slate-500 underline" onClick={() => base44.auth.logout('/')}>Déconnexion</button></div>
    </section>
  </main>;
}

export default function RoleLayout() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authConfigured, setAuthConfigured] = useState(false);
  const [privateAccess, setPrivateAccess] = useState({ loading: true, pilot: false, coordination: false, governance: false });
  const location = useLocation();

  useEffect(() => {
    base44.auth.me().then((u) => {
      setUser(u);
      setLoading(false);
    }).catch(() => setLoading(false));
    isAuthConfigured().then(setAuthConfigured);
  }, []);

  useEffect(() => {
    let active = true;
    if (!user?.id || user.first_login || isAdmin(user)) {
      
      return () => { active = false; };
    }
    Promise.allSettled([
      base44.functions.invoke('getFijWorkspace', {}),
      base44.functions.invoke('getGovernanceWorkspace', {}),
    ]).then(([fijResult, governanceResult]) => {
      if (!active) return;
      const fij = fijResult.status === 'fulfilled' ? fijResult.value.data : {};
      const roles = fij.my_responsibilities || [];
      setPrivateAccess({
        loading: false,
        pilot: roles.some(row => ['Pilote', 'Copilote', 'Pilier'].includes(row.responsibility)),
        coordination: fij.access?.coordination === true,
        governance: isBureauLike(user) && governanceResult.status === 'fulfilled',
      });
    });
    return () => { active = false; };
  }, [user?.id, user?.first_login]);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-background flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-border border-t-secondary rounded-full animate-spin" />
      </div>
    );
  }

  // Guard first_login : si l'auth interne est configurée ET l'utilisateur
  // a first_login=true ET n'est pas admin → forcer le changement de mot de passe.
  // L'admin et les comptes existants (avant configuration) ne sont pas affectés.
  if (authConfigured && user?.first_login) {
    if (!isAdmin(user)) {
      return <Navigate to="/first-login" replace />;
    }
  }

  // L’administration garde l’application complète. Les autres comptes ne voient
  // que les espaces explicitement attribués, sans l’ancien shell STAR.
  if (!isAdmin(user)) {
    if (privateAccess.loading) return <div className="fixed inset-0 grid place-items-center bg-[#f6f7f6]"><p role="status" className="text-sm text-slate-600">Vérification de vos espaces…</p></div>;
    const landing = landingForAccess(privateAccess);
    const allowed = (privateAccess.governance && location.pathname === '/app/pilotage')
      || (privateAccess.coordination && location.pathname === '/app/responsabilites/fij-coordination')
      || (privateAccess.pilot && location.pathname === '/app/responsabilites/fij-pilote');
    if (!allowed) return landing ? <Navigate to={landing} replace /> : <NoAssignedWorkspace />;

  }

  const path = location.pathname;
  if (isAdmin(user) && ![pilot,coord,governance].includes(path) && !management.some(([to])=>path===to || path.startsWith(to+'/'))) return <Navigate to="/app/admin" replace/>;
  return <AssignedShell user={user} access={privateAccess}>{path===governance
    ? <GovernanceWorkspace key={location.search} requestedMode={new URLSearchParams(location.search).get('espace')}/>
    : <Outlet/>}</AssignedShell>;
}

function landingForAccess(access) {
  // L’ordre exprime l’espace principal au premier accès; les autres espaces
  // explicitement attribués restent ouvrables par leur URL interne autorisée.
  if (access.governance) return '/app/pilotage';
  if (access.coordination) return '/app/responsabilites/fij-coordination';
  if (access.pilot) return '/app/responsabilites/fij-pilote';
  return '';
}
