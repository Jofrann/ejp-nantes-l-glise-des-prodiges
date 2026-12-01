import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import FijPageShell from "./FijPageShell";
import { useAuth } from "@/lib/AuthContext";
import { isAdmin } from "@/lib/permissions";
import { useFijData } from "@/hooks/useFijData";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import "./fijLightWorkspace.css";
const stages = [
  ["decouvrir", "Découvrir"],
  ["se_former", "Se former"],
  ["servir", "Servir"],
  ["transmettre", "Transmettre"],
];
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(
    new Date(),
  );
const nameOf = (p) =>
  p.full_name ||
  p.name ||
  [p.first_name, p.last_name].filter(Boolean).join(" ") ||
  "Sans nom";
const roleLabel = (value) =>
  ({
    pilot: "Pilote",
    pilote: "Pilote",
    copilot: "Copilote",
    copilote: "Copilote",
    pillar: "Pilier",
    pilier: "Pilier",
    member: "Membre",
    membre: "Membre",
  })[value] ||
  value ||
  "Membre";
const stageLabel = (value) =>
  stages.find(([key]) => key === value)?.[1] || "À renseigner";
const call = async (name, data) =>
  (await base44.functions.invoke(name, data)).data;
function Field({ label, children }) {
  const generated = React.useId(),
    items = React.Children.toArray(children),
    control = items.find(React.isValidElement),
    id = control?.props.id || generated;
  return (
    <div className="fl-field">
      <label htmlFor={id}>{label}</label>
      {items.map((child) =>
        child === control ? React.cloneElement(child, { id }) : child,
      )}
    </div>
  );
}

function inPeriod(date, reference, mode) {
  if (!date) return false;
  if (mode === "day") return date === reference;
  if (mode === "month") return date.slice(0, 7) === reference.slice(0, 7);
  const start = new Date(reference + "T12:00:00");
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return (
    new Date(date + "T12:00:00") >= start &&
    new Date(date + "T12:00:00") < new Date(start.getTime() + 7 * 86400000)
  );
}
function Metrics({
  metrics,
  members = [],
  evangelizations = [],
  integrations = [],
}) {
  const values = [
    metrics?.evangelized ??
      evangelizations.reduce((n, e) => n + Number(e.count || 0), 0),
    metrics?.accompanied ?? metrics?.accompanying ?? members.length,
    metrics?.integrations ?? metrics?.integrated ?? integrations.length,
  ];
  return (
    <div className="fl-metrics">
      {[
        "Personnes évangélisées",
        "En accompagnement",
        "Intégrations acceptées",
      ].map((label, i) => (
        <article key={label}>
          <span>{label}</span>
          <strong>{values[i]}</strong>
          <small>Données enregistrées</small>
        </article>
      ))}
    </div>
  );
}
export default function FijLightWorkspace({ coordination = false }) {
  const { user } = useAuth();
  const administrator = isAdmin(user);
  const context = useFijData(),
    [params, setParams] = useSearchParams();
  const selected = params.get("fij_id") || "",
    tab = params.get("vue") || "home";
  const [data, setData] = useState(null),
    [loading, setLoading] = useState(true),
    [readError, setReadError] = useState(""),
    [editing, setEditing] = useState(null),
    [draft, setDraft] = useState({}),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [activity, setActivity] = useState(null),
    [mode, setMode] = useState("week"),
    [date, setDate] = useState(today());
  const epoch = useRef(0),
    opener = useRef(null);
  const reload = useCallback(async () => {
    const current = ++epoch.current;
    setLoading(true);
    setReadError("");
    try {
      const result = await call(
        "getFijWorkspace",
        selected ? { fij_id: selected } : {},
      );
      if (current === epoch.current) setData(result);
    } catch (e) {
      if (current === epoch.current)
        setReadError(e.message || "Impossible de charger cet espace.");
    } finally {
      if (current === epoch.current) setLoading(false);
    }
  }, [selected]);
  useEffect(() => {
    reload();
    return () => {
      epoch.current++;
    };
  }, [reload]);
  useEffect(() => {
    if (!coordination && !selected && data?.fijs?.length) {
      const next = new URLSearchParams(params);
      next.set("fij_id", data.fijs[0].id);
      setParams(next, { replace: true });
    }
  }, [coordination, selected, data?.fijs, params, setParams]);
  const navigate = (view, id = selected) => {
    const next = new URLSearchParams(params);
    next.set("vue", view);
    if (id) next.set("fij_id", id);
    else next.delete("fij_id");
    setParams(next);
    setActivity(null);
    setNotice("");
  };
  const fijs = data?.fijs || [],
    fij =
      coordination && !selected
        ? null
        : data?.fij || (!coordination ? fijs[0] : null),
    members = data?.members || [],
    perms = data?.permissions || {};
  const canEdit = Boolean(perms.edit_members),
    editableReport =
      canEdit &&
      !(
        draft.id &&
        data?.reports?.some(
          (r) => r.id === draft.id && r.status === "submitted",
        )
      ),
    canNominate = coordination && Boolean(perms.nominate);
  const begin = (type, values = {}) => {
    opener.current = document.activeElement;
    setEditing(type);
    setDraft({ ...values });
    setError("");
  };
  const set = (key, value) =>
    setDraft((previous) => ({ ...previous, [key]: value }));
  const close = () => {
    if (saving) return;
    setEditing(null);
    setError("");
  };
  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    setError("");
    let fn,
      payload = {
        fij_id: fij?.id || draft.fij_id,
        id: draft.id,
        expected_updated_date: draft.updated_date,
      };
    if (editing === "member") {
      if (!draft.full_name?.trim()) {
        setError("Indique le nom de la personne.");
        return;
      }
      fn = "saveFijMember";
      payload.member = {
        full_name: draft.full_name,
        phone: draft.phone || "",
        email: draft.email || "",
        notes: draft.notes || "",
        ...(draft.servir_stage ? { servir_stage: draft.servir_stage } : {}),
      };
      if (
        Object.hasOwn(draft, "pillar") &&
        !["Pilote", "Copilote"].includes(
          roleLabel(draft.responsibility || draft.assignment),
        )
      )
        payload.member.pillar = draft.pillar;
      if (
        coordination &&
        draft.user_id !== members.find((p) => p.id === draft.id)?.user_id
      )
        payload.member.user_id = draft.user_id || "";
    }
    if (editing === "information") {
      if (!draft.name?.trim()) {
        setError("Indique le nom de la FIJ.");
        return;
      }
      fn = "saveFijInformation";
      payload.information = {
        name: draft.name,
        meeting_day: draft.meeting_day || "",
        meeting_time: draft.meeting_time || "",
        address: draft.address || "",
        description: draft.description || "",
      };
    }
    if (editing === "team") {
      if (
        draft.pilot_member_id &&
        draft.pilot_member_id === draft.copilot_member_id
      ) {
        setError(
          "Choisis deux personnes différentes pour le pilote et le copilote.",
        );
        return;
      }
      fn = "nominateFijTeam";
      payload = {
        ...payload,
        pilot_member_id: draft.pilot_member_id || null,
        copilot_member_id: draft.copilot_member_id || null,
      };
    }
    if (editing === "evangelization") {
      if (
        !draft.date ||
        !Number.isInteger(Number(draft.count)) ||
        Number(draft.count) < 1
      ) {
        setError("Indique une date et un nombre entier supérieur à zéro.");
        return;
      }
      fn = "saveFijEvangelization";
      payload = { ...payload, date: draft.date, count: Number(draft.count) };
    }
    if (editing === "integration") {
      if (!draft.member_id || !draft.date || !draft.consent) {
        setError(
          "Sélectionne une personne accompagnée, une date et confirme son accord.",
        );
        return;
      }
      fn = "saveFijIntegration";
      payload = {
        ...payload,
        member_id: draft.member_id,
        date: draft.date,
        consent: true,
      };
    }
    if (editing === "attendance") {
      if (!draft.meeting_date || !draft.title?.trim()) {
        setError("Indique la date et le nom de la rencontre.");
        return;
      }
      fn = "saveFijAttendanceReport";
      payload.report = {
        ...draft,
        guests: String(draft.guest_text || "")
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        meal_count:
          draft.meal_count === "" || draft.meal_count == null
            ? null
            : Number(draft.meal_count),
      };
    }
    if (editing === "program") {
      if (
        !draft.date ||
        !draft.title?.trim() ||
        !draft.member_id ||
        !draft.service?.trim()
      ) {
        setError(
          "Renseigne la date, la rencontre, le service et la personne affectée.",
        );
        return;
      }
      fn = "saveFijProgram";
      payload.program = { ...draft };
    }
    if (editing === "summary") {
      if (!draft.period_start || !draft.period_end) {
        setError("Choisis la période du compte rendu.");
        return;
      }
      fn = "saveFijSummaryReport";
      payload = { ...payload, ...draft };
    }
    if (!fn) return;
    setSaving(true);
    try {
      await call(fn, payload);
      setEditing(null);
      setNotice("Modifications enregistrées.");
      await reload();
    } catch (e) {
      setError(
        e.message || "Enregistrement impossible. Tes saisies sont conservées.",
      );
    } finally {
      setSaving(false);
    }
  };
  const memberRoles = (p) => roleLabel(p.responsibility || p.assignment);
  const currentPilot = members.find((p) => memberRoles(p) === "Pilote"),
    currentCopilot = members.find((p) => memberRoles(p) === "Copilote");
  const sectionTitle =
    tab === "activities"
      ? "Les activités"
      : tab === "trajectory"
        ? "La trajectoire"
        : tab === "report"
          ? "Le compte rendu"
          : fij?.name || "Les Familles d’Impact";
  const roleBadge = (p) => (
    <span className="fl-role-group">
      <span className="fl-tag">{memberRoles(p)}</span>
      {(p.coordination_member || p.coordination) && (
        <span className="fl-tag fl-neutral">Membre de la coordination FIJ</span>
      )}
    </span>
  );
  const peopleTable = () => (
    <section className="fl-card">
      <div className="fl-section-head">
        <h2>Les personnes accompagnées</h2>
        {canEdit && tab === "activities" && activity === "accompaniment" && (
          <Button
            onClick={() =>
              begin("member", {
                full_name: "",
                servir_stage: "decouvrir",
                notes: "",
              })
            }
          >
            Ajouter une personne
          </Button>
        )}
      </div>
      {members.length ? (
        <div className="fl-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Personne</th>
                <th>Responsabilité</th>
                <th>Parcours « Servir »</th>
                <th>Intégration</th>
              </tr>
            </thead>
            <tbody>
              {members.map((p) => (
                <tr
                  key={p.id}
                  tabIndex={0}
                  onClick={() =>
                    begin("member", { ...p, full_name: nameOf(p) })
                  }
                  onKeyDown={(e) => {
                    if (
                      e.target === e.currentTarget &&
                      ["Enter", " "].includes(e.key)
                    ) {
                      e.preventDefault();
                      begin("member", { ...p, full_name: nameOf(p) });
                    }
                  }}
                  aria-label={"Ouvrir la fiche de " + nameOf(p)}
                >
                  <td>
                    <button
                      className="fl-member-button"
                      onClick={(e) => {
                        e.stopPropagation();
                        begin("member", { ...p, full_name: nameOf(p) });
                      }}
                    >
                      {nameOf(p)}
                    </button>
                  </td>
                  <td>{roleBadge(p)}</td>
                  <td>
                    <span className="fl-tag fl-neutral">
                      {stageLabel(p.servir_stage)}
                    </span>
                  </td>
                  <td>
                    {(data.integrations || []).some((i) => i.member_id === p.id)
                      ? "Acceptée"
                      : "Non renseignée"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="fl-empty">
          Aucune personne accompagnée enregistrée dans cette FIJ.
        </p>
      )}
    </section>
  );
  const tabs = coordination
    ? [
        ["home", "Familles d’Impact"],
        ["trajectory", "Trajectoire"],
        ["report", "Compte rendu"],
      ]
    : [
        ["home", "Ma FIJ"],
        ["activities", "Activités"],
        ["report", "Compte rendu"],
      ];
  return (
    <FijPageShell
      accessLevel={context.accessLevel}
      breadcrumbLabel={coordination ? "Coordination FIJ" : "Pilote FIJ"}
      visualDashboard
      requiredRoles={coordination ? ["coordination"] : null}
      minimalWorkspace
    >
      <div className="fij-light">
        <div className="fl-title">
          <div>
            <p className="fl-eyebrow">
              {coordination ? "Coordination FIJ" : "Pilotes et serviteurs FIJ"}
            </p>
            <h1>{sectionTitle}</h1>
            <p>
              Les personnes, les résultats et le travail de la FIJ, dans un même
              espace.
            </p>
          </div>
          {fijs.length > 1 && !coordination && (
            <Field label="Ma FIJ">
              <select
                value={selected || fij?.id || ""}
                onChange={(e) => navigate(tab, e.target.value)}
              >
                {fijs.map((f) => (
                  <option value={f.id} key={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <nav className="fl-tabs" aria-label="Espace FIJ">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              aria-current={tab === key ? "page" : undefined}
              onClick={() => navigate(key)}
            >
              {label}
            </button>
          ))}
        </nav>
        {notice && (
          <p className="fl-notice" role="status">
            {notice}
          </p>
        )}
        {readError ? (
          <section className="fl-card" role="alert">
            <p>{readError}</p>
            <Button onClick={reload}>Réessayer</Button>
          </section>
        ) : loading ? (
          <section className="fl-card" role="status">
            Chargement des données…
          </section>
        ) : (
          <>
            {coordination && selected && (
              <Button
                variant="outline"
                className="fl-back"
                onClick={() => navigate("home", "")}
              >
                ← Toutes les FIJ
              </Button>
            )}
            {tab === "home" && coordination && !selected && (
              <>
                <Metrics metrics={data?.metrics} />
                <div className="fl-house-grid">
                  {fijs.map((f) => (
                    <button
                      className="fl-card fl-house"
                      key={f.id}
                      onClick={() => navigate("home", f.id)}
                    >
                      <h2>{f.name}</h2>
                      <p>
                        {f.meeting_day || "Jour à renseigner"}
                        {f.meeting_time ? " · " + f.meeting_time : ""}
                      </p>
                      <span>Ouvrir les résultats et l’équipe ↗</span>
                    </button>
                  ))}
                </div>
                {!fijs.length && (
                  <p className="fl-empty">
                    Aucune FIJ accessible. Les appartenances et les affectations
                    se gèrent dans les outils existants.
                  </p>
                )}
              </>
            )}
            {tab === "home" && fij && (
              <>
                <div className="fl-family">
                  <div>
                    <strong>
                      {fij.meeting_day || "Jour à renseigner"}
                      {fij.meeting_time ? " · " + fij.meeting_time : ""}
                    </strong>
                    <p>{fij.address || "Lieu à renseigner"}</p>
                    <small>{fij.description}</small>
                  </div>
                  {perms.edit_information && (
                    <Button
                      variant="outline"
                      onClick={() => begin("information", fij)}
                    >
                      Modifier les informations
                    </Button>
                  )}
                </div>
                <Metrics
                  metrics={data?.metrics}
                  members={members}
                  evangelizations={data.evangelizations}
                  integrations={data.integrations}
                />
                <section className="fl-card">
                  <div className="fl-section-head">
                    <div>
                      <h2>Équipe de la FIJ</h2>
                      <p>
                        {canNominate
                          ? "Un pilote et un copilote au maximum, parmi les membres de cette FIJ."
                          : "Le pilote et le copilote sont désignés par la coordination."}
                      </p>
                    </div>
                    {canNominate && (
                      <Button
                        variant="outline"
                        onClick={() =>
                          begin("team", {
                            pilot_member_id: currentPilot?.id || "",
                            copilot_member_id: currentCopilot?.id || "",
                            updated_date: fij.updated_date,
                          })
                        }
                      >
                        Désigner le pilote et le copilote
                      </Button>
                    )}
                  </div>
                  <div className="fl-team">
                    <div>
                      <span>Pilote</span>
                      <strong>
                        {currentPilot
                          ? nameOf(currentPilot)
                          : fij.pilot_name || "Non désigné"}
                      </strong>
                    </div>
                    <div>
                      <span>Copilote</span>
                      <strong>
                        {currentCopilot
                          ? nameOf(currentCopilot)
                          : fij.copilot_name || "Non désigné"}
                      </strong>
                    </div>
                  </div>
                  <p className="fl-divider">
                    Piliers :{" "}
                    {members
                      .filter((p) => memberRoles(p) === "Pilier")
                      .map(nameOf)
                      .join(" · ") || "Aucun pilier désigné"}
                  </p>
                  {perms.pillars && (
                    <p className="fl-help">
                      Ouvre la fiche d’un membre pour le désigner pilier.
                    </p>
                  )}
                </section>
                {peopleTable()}
                {coordination && (
                  <section className="fl-card">
                    <div className="fl-section-head">
                      <h2>Programmation de la FIJ</h2>
                    </div>
                    {(data.programs || []).map((p) => (
                      <div key={p.id} className="fl-list-row">
                        <span>
                          {p.date} · {p.title}
                        </span>
                        <span>
                          {nameOf(
                            members.find((m) => m.id === p.member_id) || {},
                          )}{" "}
                          · {p.service}
                        </span>
                      </div>
                    ))}
                    {!data.programs?.length && (
                      <p className="fl-empty">Aucun service programmé.</p>
                    )}
                  </section>
                )}
              </>
            )}
            {!coordination && !fij && (
              <p className="fl-empty">
                Aucune FIJ ne t’est actuellement affectée. Contacte la
                coordination.
              </p>
            )}
            {tab === "activities" && fij && (
              <>
                {!activity ? (
                  <>
                    <div className="fl-activities">
                      {[
                        [
                          "evangelization",
                          "Évangélisation",
                          "Les sorties et les personnes rencontrées.",
                        ],
                        [
                          "accompaniment",
                          "Accompagnement",
                          "Les personnes et leur parcours.",
                        ],
                        [
                          "integration",
                          "Intégration",
                          "Les personnes accompagnées qui donnent leur accord.",
                        ],
                      ].map(([key, label, sub]) => (
                        <button
                          className="fl-card"
                          key={key}
                          onClick={() => setActivity(key)}
                        >
                          <span>↗</span>
                          <h2>{label}</h2>
                          <p>{sub}</p>
                        </button>
                      ))}
                    </div>
                    <section className="fl-card">
                      <div className="fl-section-head">
                        <h2>Programmation de la FIJ</h2>
                        {canEdit && (
                          <Button
                            onClick={() =>
                              begin("program", {
                                date: today(),
                                title: "Rencontre FIJ",
                                service: "",
                                member_id: "",
                              })
                            }
                          >
                            Préparer un service
                          </Button>
                        )}
                      </div>
                      {(data.programs || []).map((p) => (
                        <button
                          key={p.id}
                          className="fl-list-row"
                          onClick={() => begin("program", p)}
                        >
                          <span>
                            {p.date} · {p.title}
                          </span>
                          <span>
                            {nameOf(
                              members.find((m) => m.id === p.member_id) || {},
                            )}{" "}
                            · {p.service}
                          </span>
                          <span>Modifier ↗</span>
                        </button>
                      ))}
                      {!data.programs?.length && (
                        <p className="fl-empty">Aucun service programmé.</p>
                      )}
                    </section>
                  </>
                ) : (
                  <>
                    <Button variant="ghost" onClick={() => setActivity(null)}>
                      ← Activités
                    </Button>
                    {activity === "accompaniment" ? (
                      peopleTable()
                    ) : (
                      <section className="fl-card">
                        <div className="fl-section-head">
                          <h2>
                            {activity === "evangelization"
                              ? "Les sorties enregistrées"
                              : "Les intégrations acceptées"}
                          </h2>
                          {canEdit && (
                            <Button
                              onClick={() =>
                                begin(activity, {
                                  date: today(),
                                  count: "",
                                  member_id: "",
                                  consent: false,
                                })
                              }
                            >
                              {activity === "evangelization"
                                ? "Enregistrer une sortie"
                                : "Enregistrer un accord"}
                            </Button>
                          )}
                        </div>
                        {(activity === "evangelization"
                          ? data.evangelizations || []
                          : data.integrations || []
                        ).map((row) => (
                          <div className="fl-list-row" key={row.id}>
                            <span>{row.date}</span>
                            <span>
                              {activity === "evangelization"
                                ? row.count + " personnes"
                                : nameOf(
                                    members.find(
                                      (p) => p.id === row.member_id,
                                    ) || {},
                                  )}
                            </span>
                          </div>
                        ))}
                        <p className="fl-help">
                          {activity === "integration"
                            ? "Les accords sont enregistrés dans EJP. Le raccordement à l’application Familles de Disciples sera traité ultérieurement."
                            : "Les totaux sont calculés à partir des sorties enregistrées."}
                        </p>
                      </section>
                    )}
                  </>
                )}
              </>
            )}
            {tab === "trajectory" && (
              <section className="fl-card">
                <h2>Une trajectoire commune</h2>
                <svg
                  viewBox="0 0 900 250"
                  role="img"
                  aria-label="Repères du cycle annuel"
                >
                  <path
                    d="M0 240 L150 115 L260 185 L400 65 L540 150 L730 30 L900 155 L900 250Z"
                    fill="#edf0eb"
                  />
                  <path
                    d="M65 210 C240 180 270 190 390 140 S650 130 835 55"
                    fill="none"
                    stroke="#d1b481"
                    strokeWidth="3"
                  />
                  {[
                    [65, 210],
                    [310, 165],
                    [590, 125],
                    [835, 55],
                  ].map(([x, y], i) => (
                    <g key={i}>
                      <circle
                        cx={x}
                        cy={y}
                        r="8"
                        fill="white"
                        stroke="#926723"
                        strokeWidth="3"
                      />
                      <text x={x} y={y + 28} textAnchor="middle">
                        T{i + 1}
                      </text>
                    </g>
                  ))}
                </svg>
                <p className="fl-help">
                  Repères de lecture uniquement. Le plan annuel validé et ses
                  objectifs n’ont pas encore été renseignés ; aucune comparaison
                  attendu / réel n’est calculée.
                </p>
                {coordination && <Link to="/app/responsabilites/fij-coordination/reporting">Consulter le reporting existant →</Link>}
              </section>
            )}
            {tab === "report" && (
              <>
                <section className="fl-card">
                  <div className="fl-section-head">
                    <h2>Présences et rencontres</h2>
                    {fij && canEdit && (
                      <Button
                        onClick={() =>
                          begin("attendance", {
                            meeting_date: date,
                            title: "Rencontre FIJ",
                            attendance: {},
                            guest_text: "",
                            meal_count: "",
                            observations: "",
                            status: "draft",
                          })
                        }
                      >
                        Renseigner une rencontre
                      </Button>
                    )}
                  </div>
                  <div className="fl-filters">
                    <Field label="Vue">
                      <select
                        value={mode}
                        onChange={(e) => setMode(e.target.value)}
                      >
                        <option value="day">Jour</option>
                        <option value="week">Semaine</option>
                        <option value="month">Mois</option>
                      </select>
                    </Field>
                    <Field label="Date de référence">
                      <Input
                        type="date"
                        value={date}
                        onChange={(e) => setDate(e.target.value || today())}
                      />
                    </Field>
                  </div>
                  {(data.reports || [])
                    .filter((r) => inPeriod(r.meeting_date, date, mode))
                    .sort((a, b) =>
                      a.meeting_date.localeCompare(b.meeting_date),
                    )
                    .map((r) => (
                      <button
                        key={r.id}
                        className="fl-list-row"
                        onClick={() =>
                          begin("attendance", {
                            ...r,
                            guest_text: (r.guests || []).join("\n"),
                          })
                        }
                      >
                        <span>
                          {r.meeting_date} · {r.title}
                        </span>
                        <span>
                          {
                            Object.values(r.attendance || {}).filter(
                              (s) => s === "present",
                            ).length
                          }{" "}
                          présents · {r.guests?.length || 0} invités
                        </span>
                        <span>
                          {r.status === "submitted" ? "Envoyé" : "Brouillon"} ↗
                        </span>
                      </button>
                    ))}
                  {!(data.reports || []).some((r) =>
                    inPeriod(r.meeting_date, date, mode),
                  ) && (
                    <p className="fl-empty">
                      Aucun CR de présence sur cette période.
                    </p>
                  )}
                </section>
                <section className="fl-card">
                  <div className="fl-section-head">
                    <div>
                      <h2>Le regard sur la période</h2>
                      <p>
                        Les faits enregistrés, puis vos observations et
                        recommandations.
                      </p>
                    </div>
                    {((fij && canEdit) ||
                      (coordination && data?.access?.coordination)) && (
                      <Button
                        variant="outline"
                        onClick={() =>
                          begin("summary", {
                            period_start: date,
                            period_end: date,
                            observations: "",
                            recommendations: "",
                            status: "draft",
                          })
                        }
                      >
                        Préparer un compte rendu
                      </Button>
                    )}
                  </div>
                  {(data.summary_reports || []).map((r) => (
                    <article className="fl-summary" key={r.id}>
                      <strong>
                        {r.period_start} → {r.period_end}
                      </strong>
                      <p>
                        {r.observations || "Sans observation complémentaire."}
                      </p>
                      <span className="fl-tag">
                        {r.status === "submitted" ? "Transmis" : "Brouillon"}
                      </span>
                      {r.status === "draft" && (
                        <Button
                          variant="outline"
                          onClick={() => begin("summary", r)}
                        >
                          Reprendre le brouillon
                        </Button>
                      )}
                    </article>
                  ))}
                  <p className="fl-help">
                    Les comptes rendus envoyés remontent à la coordination, puis
                    au Bureau. Les comptes rendus historiques restent
                    accessibles dans les outils.
                  </p>
                </section>
              </>
            )}
          </>
        )}
        {administrator && <details className="fl-tools">
          <summary>Tous les outils existants</summary>
          <div>
            {(coordination
              ? [
                  ["registre", "Registre"],
                  ["reporting", "Reporting détaillé"],
                  ["cr-jeudi", "Comptes rendus historiques"],
                  ["relances", "Relances"],
                  ["transferts", "Transferts"],
                  ["pilotes", "Pilotes"],
                  ["communications", "Communications"],
                  ["documents", "Documents"],
                  ["ouvertures", "Ouvertures"],
                  ["consecrations", "Consécrations"],
                  ["pause", "Pauses"],
                  ["alertes", "Alertes"],
                ]
              : [
                  ["mes-fij", "Mes FIJ · détail historique"],
                  ["cr", "Comptes rendus historiques"],
                  ["communications", "Communications"],
                  ["documents", "Documents"],
                  ["alertes", "Alertes"],
                ]
            ).map(([path, label]) => (
              <Link
                key={path}
                to={
                  "/app/responsabilites/" +
                  (coordination ? "fij-coordination/" : "fij-pilote/") +
                  path
                }
              >
                {label} →
              </Link>
            ))}
          </div>
        </details>}
      </div>
      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent
          className="fij-light-dialog"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus?.();
          }}
          onInteractOutside={(e) => {
            if (saving) e.preventDefault();
          }}
        >
          <DialogTitle>
            {
              {
                member: "Fiche membre",
                information: "Informations de la FIJ",
                team: "Désigner le pilote et le copilote",
                evangelization: "Enregistrer une sortie",
                integration: "Accord d’intégration",
                attendance: "Compte rendu de présence",
                program: "Programmation",
                summary: "Compte rendu de période",
              }[editing]
            }
          </DialogTitle>
          <DialogDescription>
            {fij?.name || "Coordination FIJ"} ·{" "}
            {editing === "team"
              ? "Ces désignations remplacent les titulaires actuels. L’appartenance à la coordination reste distincte."
              : "Les modifications sont enregistrées dans EJP."}
          </DialogDescription>
          <form
            noValidate
            onSubmit={save}
            className="fl-form"
            aria-busy={saving}
          >
            {editing === "member" && (
              <>
                {draft.id && (
                  <div>
                    {roleBadge(draft)}
                    {["Pilote", "Copilote"].includes(memberRoles(draft)) && (
                      <p className="fl-help">
                        Désignation par la coordination.
                      </p>
                    )}
                  </div>
                )}
                <Field label="Nom">
                  <Input
                    value={draft.full_name || ""}
                    onChange={(e) => set("full_name", e.target.value)}
                    disabled={!canEdit}
                  />
                </Field>
                <div className="fl-columns">
                  <Field label="Téléphone">
                    <Input
                      type="tel"
                      value={draft.phone || ""}
                      onChange={(e) => set("phone", e.target.value)}
                      disabled={!canEdit}
                    />
                  </Field>
                  <Field label="Email">
                    <Input
                      type="email"
                      value={draft.email || ""}
                      onChange={(e) => set("email", e.target.value)}
                      disabled={!canEdit}
                    />
                  </Field>
                </div>
                {coordination && data?.users && canEdit && (
                  <Field label="Compte utilisateur lié · facultatif">
                    <select
                      disabled={["Pilote", "Copilote"].includes(
                        memberRoles(draft),
                      )}
                      value={draft.user_id || ""}
                      onChange={(e) => set("user_id", e.target.value)}
                    >
                      <option value="">Aucun compte lié</option>
                      {data.users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name || u.id}
                        </option>
                      ))}
                    </select>
                    <small>
                      Pour changer le compte d’un titulaire, retire d’abord sa
                      désignation dans l’équipe.
                    </small>
                  </Field>
                )}
                <Field label="Parcours Servir">
                  <select
                    value={draft.servir_stage || ""}
                    onChange={(e) => set("servir_stage", e.target.value)}
                    disabled={!canEdit}
                  >
                    <option value="">À renseigner</option>
                    {stages.map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
                {draft.id &&
                  perms.pillars &&
                  !["Pilote", "Copilote"].includes(memberRoles(draft)) && (
                    <Field label="Responsabilité dans cette FIJ">
                      <select
                        value={
                          (draft.pillar ??
                          (draft.is_pillar || memberRoles(draft) === "Pilier"))
                            ? "pillar"
                            : "member"
                        }
                        onChange={(e) =>
                          set("pillar", e.target.value === "pillar")
                        }
                      >
                        <option value="member">Membre</option>
                        <option value="pillar">Pilier</option>
                      </select>
                    </Field>
                  )}
                <Field label="Notes d’accompagnement">
                  <Textarea
                    value={draft.notes || ""}
                    onChange={(e) => set("notes", e.target.value)}
                    disabled={!canEdit}
                  />
                </Field>
                <h3>Évolution</h3>
                {(
                  draft.history ||
                  draft.servir_history ||
                  draft.stage_history ||
                  []
                ).map((h, i) => (
                  <p className="fl-help" key={i}>
                    {h.date || h.created_date} ·{" "}
                    {h.text || h.to || stageLabel(h.stage || h.servir_stage)}
                  </p>
                ))}
                {!draft.history?.length &&
                  !draft.servir_history?.length &&
                  !draft.stage_history?.length && (
                    <p className="fl-help">Aucun changement enregistré.</p>
                  )}
                <h3>Présences</h3>
                {(data?.reports || [])
                  .filter(
                    (r) =>
                      r.attendance?.[draft.id] &&
                      r.attendance[draft.id] !== "unrecorded",
                  )
                  .map((r) => (
                    <p className="fl-help" key={r.id}>
                      {r.meeting_date} · {r.title} ·{" "}
                      {
                        {
                          present: "Présent",
                          absent: "Absent",
                          excused: "Excusé",
                        }[r.attendance[draft.id]]
                      }
                    </p>
                  ))}
              </>
            )}
            {editing === "information" && (
              <>
                <Field label="Nom de la FIJ">
                  <Input
                    value={draft.name || ""}
                    onChange={(e) => set("name", e.target.value)}
                  />
                </Field>
                <div className="fl-columns">
                  <Field label="Jour">
                    <select
                      value={draft.meeting_day || ""}
                      onChange={(e) => set("meeting_day", e.target.value)}
                    >
                      <option value="">À renseigner</option>
                      {[
                        "Lundi",
                        "Mardi",
                        "Mercredi",
                        "Jeudi",
                        "Vendredi",
                        "Samedi",
                        "Dimanche",
                      ].map((d) => (
                        <option key={d}>{d}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Heure facultative">
                    <Input
                      type="time"
                      value={draft.meeting_time || ""}
                      onChange={(e) => set("meeting_time", e.target.value)}
                    />
                  </Field>
                </div>
                <Field label="Lieu ou lien de rencontre">
                  <Input
                    value={draft.address || ""}
                    onChange={(e) => set("address", e.target.value)}
                  />
                </Field>
                <Field label="Présentation">
                  <Textarea
                    value={draft.description || ""}
                    onChange={(e) => set("description", e.target.value)}
                  />
                </Field>
              </>
            )}
            {editing === "team" && (
              <>
                {[
                  ["pilot_member_id", "Pilote"],
                  ["copilot_member_id", "Copilote"],
                ].map(([key, label]) => (
                  <Field key={key} label={label}>
                    <select
                      value={draft[key] || ""}
                      onChange={(e) => set(key, e.target.value)}
                    >
                      <option value="">Non désigné</option>
                      {members
                        .filter((p) => p.is_active !== false)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {nameOf(p)}
                          </option>
                        ))}
                    </select>
                  </Field>
                ))}
                <p className="fl-help">
                  Un titulaire par poste. Une même personne ne peut pas occuper
                  les deux postes dans cette FIJ.
                </p>
              </>
            )}
            {["evangelization", "integration", "program"].includes(editing) && (
              <Field label="Date">
                <Input
                  type="date"
                  value={draft.date || ""}
                  onChange={(e) => set("date", e.target.value)}
                />
              </Field>
            )}
            {editing === "evangelization" && (
              <Field label="Personnes évangélisées">
                <Input
                  type="number"
                  min="1"
                  step="1"
                  value={draft.count || ""}
                  onChange={(e) => set("count", e.target.value)}
                />
              </Field>
            )}
            {["integration", "program"].includes(editing) && (
              <Field
                label={
                  editing === "integration"
                    ? "Personne accompagnée"
                    : "Personne affectée"
                }
              >
                <select
                  value={draft.member_id || ""}
                  onChange={(e) => set("member_id", e.target.value)}
                >
                  <option value="">Choisir une personne</option>
                  {members.map((p) => (
                    <option key={p.id} value={p.id}>
                      {nameOf(p)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {editing === "integration" && (
              <>
                <label className="fl-check">
                  <input
                    type="checkbox"
                    checked={!!draft.consent}
                    onChange={(e) => set("consent", e.target.checked)}
                  />
                  La personne a donné son accord pour l’intégration.
                </label>
                <p className="fl-help">
                  L’accord sera conservé dans EJP. Aucun transfert automatique
                  vers les Familles de Disciples.
                </p>
              </>
            )}
            {editing === "program" && (
              <>
                <Field label="Rencontre / événement">
                  <Input
                    value={draft.title || ""}
                    onChange={(e) => set("title", e.target.value)}
                  />
                </Field>
                <Field label="Service / mission">
                  <Input
                    value={draft.service || ""}
                    onChange={(e) => set("service", e.target.value)}
                  />
                </Field>
                <p className="fl-help">
                  Un compte utilisateur lié au membre est nécessaire pour
                  retrouver ce service dans son agenda.
                </p>
              </>
            )}
            {editing === "attendance" && (
              <>
                <Field label="Date de la rencontre">
                  <Input
                    type="date"
                    value={draft.meeting_date || ""}
                    onChange={(e) => set("meeting_date", e.target.value)}
                    disabled={!editableReport}
                  />
                </Field>
                <Field label="Nom de la rencontre">
                  <Input
                    value={draft.title || ""}
                    onChange={(e) => set("title", e.target.value)}
                    disabled={!editableReport}
                  />
                </Field>
                <h3>Personnes accompagnées</h3>
                {members
                  .filter((p) => !draft.fij_id || p.fij_id === draft.fij_id)
                  .map((p) => (
                    <Field key={p.id} label={nameOf(p)}>
                      <select
                        value={draft.attendance?.[p.id] || "unrecorded"}
                        disabled={!editableReport}
                        onChange={(e) =>
                          set("attendance", {
                            ...draft.attendance,
                            [p.id]: e.target.value,
                          })
                        }
                      >
                        <option value="unrecorded">Non renseignée</option>
                        <option value="present">Présent</option>
                        <option value="absent">Absent</option>
                        <option value="excused">Excusé</option>
                      </select>
                    </Field>
                  ))}
                <Field label="Invités présents · un nom par ligne">
                  <Textarea
                    value={draft.guest_text || ""}
                    disabled={!editableReport}
                    onChange={(e) => set("guest_text", e.target.value)}
                  />
                </Field>
                <Field label="Participants au repas · facultatif">
                  <Input
                    type="number"
                    min="0"
                    value={draft.meal_count ?? ""}
                    disabled={!editableReport}
                    onChange={(e) => set("meal_count", e.target.value)}
                  />
                </Field>
                <Field label="Observations">
                  <Textarea
                    value={draft.observations || ""}
                    disabled={!editableReport}
                    onChange={(e) => set("observations", e.target.value)}
                  />
                </Field>
                {editableReport && (
                  <Field label="Action">
                    <select
                      value={draft.status || "draft"}
                      onChange={(e) => set("status", e.target.value)}
                    >
                      <option value="draft">Conserver en brouillon</option>
                      <option value="submitted">
                        Envoyer à la coordination
                      </option>
                    </select>
                  </Field>
                )}
                {draft.status === "submitted" && canEdit && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setDraft((previous) => ({
                        ...previous,
                        id: undefined,
                        updated_date: undefined,
                        status: "draft",
                      }))
                    }
                  >
                    Créer une version corrigée
                  </Button>
                )}
              </>
            )}
            {editing === "summary" && (
              <>
                <div className="fl-columns">
                  <Field label="Début de période">
                    <Input
                      type="date"
                      value={draft.period_start || ""}
                      onChange={(e) => set("period_start", e.target.value)}
                    />
                  </Field>
                  <Field label="Fin de période">
                    <Input
                      type="date"
                      value={draft.period_end || ""}
                      onChange={(e) => set("period_end", e.target.value)}
                    />
                  </Field>
                </div>
                <Field label="Observations">
                  <Textarea
                    value={draft.observations || ""}
                    onChange={(e) => set("observations", e.target.value)}
                  />
                </Field>
                {coordination && (
                  <Field label="Recommandations">
                    <Textarea
                      value={draft.recommendations || ""}
                      onChange={(e) => set("recommendations", e.target.value)}
                    />
                  </Field>
                )}
                <Field label="Action">
                  <select
                    value={draft.status || "draft"}
                    onChange={(e) => set("status", e.target.value)}
                  >
                    <option value="draft">Conserver en brouillon</option>
                    <option value="submitted">
                      {coordination
                        ? "Transmettre au Bureau"
                        : "Envoyer à la coordination"}
                    </option>
                  </select>
                </Field>
              </>
            )}
            {error && (
              <p className="fl-error" role="alert">
                {error}
              </p>
            )}
            <footer className="fl-form-footer">
              <Button
                type="button"
                variant="outline"
                onClick={close}
                disabled={saving}
              >
                Fermer
              </Button>
              {(editing === "attendance"
                ? editableReport
                : editing === "member" || editing === "program"
                  ? canEdit
                  : true) && (
                <Button type="submit" disabled={saving}>
                  {saving
                    ? "Enregistrement…"
                    : editing === "team"
                      ? "Confirmer les désignations"
                      : "Enregistrer"}
                </Button>
              )}
            </footer>
          </form>
        </DialogContent>
      </Dialog>
    </FijPageShell>
  );
}
