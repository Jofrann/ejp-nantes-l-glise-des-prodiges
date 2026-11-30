import React,{useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {base44} from '@/api/base44Client';
export default function FijCoordinationGuard({children}){const [allowed,setAllowed]=useState(null);useEffect(()=>{let live=true;base44.functions.invoke('getFijWorkspace').then(({data})=>{if(live)setAllowed(data.access?.coordination===true)}).catch(()=>{if(live)setAllowed(false)});return()=>{live=false}},[]);if(allowed===null)return <p role="status" className="p-8">Vérification des accès…</p>;if(!allowed)return <section className="p-8"><h1>Accès réservé à la coordination FIJ</h1><p>Cet espace ne fait pas partie de vos responsabilités actuelles.</p><Link to="/app/responsabilites">Retour à mes accès</Link></section>;return children;}
