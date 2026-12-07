import { useMemo, useState } from "react";
import { expandRecord, useRecords } from "@airtable/blocks/interface/ui";
import { ArrowLeftIcon, ArrowSquareOutIcon, PaperclipIcon, PencilSimpleIcon, WarningIcon } from "@phosphor-icons/react";
import FieldEditor from "./FieldEditor";
import EvenementsSection from "./EvenementsSection";
import EquipeSection from "./EquipeSection";
import { Message } from "./ui";
import { buildNom } from "./NewCreditForm";
import { cellNumber, cellText, fmtCurrency, getFieldChoices, linkedIds, normalize } from "../utils/helpers";
import { categoriesForType, getCanalDepenses, useComptesById } from "../utils/depenses";

// Fields of the fiche, in display order. `key` = custom property of the field;
// `showFor` (optional) = parts of the Type names the field applies to (accents / case ignored),
// e.g. ["spectacle"] → only for Spectacle - Phase 1-3; `hideFor` = the reverse. `wide` = full row.
// Sections follow the client's TEMPLATE_CI sheet.
// Enregistrement sonore = every type but Vidéoclip and Spectacle (avoids matching "ep" inside other names).
const NOT_ENR = ["videoclip", "spectacle"];

const DETAIL_SECTIONS = [
  {
    title: "Information générale",
    fields: [
      { key: "ciExerciceField", label: "Exercice" },
      { key: "ciTypeField", label: "Type" },
      { key: "ciDateTravauxField", label: "Date premier travaux production" },
      // Enregistrement sonore (Single / EP / Album)
      { key: "ciDureeField", label: "Durée totale en minutes", hideFor: NOT_ENR },
      { key: "ciCommercialisationField", label: "Commercialisation physique et/ou numérique", hideFor: NOT_ENR },
      { key: "ciDateBmAlbumField", label: "Date BM album", hideFor: NOT_ENR },
      { key: "ciDateParutionField", label: "Date de commercialisation", hideFor: NOT_ENR },
      // Vidéoclip
      { key: "ciDateBm1erClipField", label: "Date BM 1er clip", showFor: ["videoclip"] },
      { key: "ciDateBmClipField", label: "Date BM clip", showFor: ["videoclip"] },
      // Spectacle (the phase is part of the Type)
      { key: "ciNbRepresentationsField", label: "# de représentations", showFor: ["spectacle"] },
      { key: "ciDatePremiereField", label: "Date première présentation devant public", showFor: ["spectacle"] },
      { key: "ciDateDebutPhaseField", label: "Date début de la phase", showFor: ["spectacle"] },
      { key: "ciDateFinPhaseField", label: "Date fin de la phase", showFor: ["spectacle"] },
      { key: "ciDateRefField", label: "Date de référence (sortie / dernière représentation)" },
    ],
  },
  {
    title: "Dossier",
    fields: [
      { key: "ciLienDbField", label: "Lien DB vers le projet", wide: true, popup: true },
      { key: "ciDateDepotField", label: "Date dépôt du dossier à la SODEC" },
      { key: "ciNoDossierField", label: "# dossier attribué par la SODEC" },
      { key: "ciNotesField", label: "Journal (notes - échanges SODEC)", wide: true },
      { key: "ciLimiteField", label: "Limite dépôt SODEC" },
      // Always on their own row, side by side.
      {
        key: "montants",
        group: [
          { key: "ciDemandeField", label: "Crédit demandé" },
          { key: "ciAccepteField", label: "Crédit accepté" },
        ],
      },
    ],
  },
  {
    title: "Personnel clé",
    team: true, // table of the canal's team (EquipeSection), no fields
    full: true, // spans both columns
    fields: [],
  },
  {
    title: "Checklist",
    checklist: true,
    fields: [
      { key: "ciChkContratField", label: "Contrat production obtenu (cession de droits au producteur)" },
      { key: "ciChkBudgetField", label: "Budget type complété" },
      { key: "ciChkVentilationField", label: "Ventilation complétée" },
      { key: "ciChkStructureField", label: "Structure financière complétée" },
      { key: "ciChkDeclarationField", label: "Déclaration du demandeur" },
      { key: "ciChkPochetteField", label: "Pochette numérique incluant la liste des crédits", hideFor: NOT_ENR },
      { key: "ciChkLicencesField", label: "Licences de reproductions déposées", hideFor: NOT_ENR },
      { key: "ciChkPanoramaField", label: "Preuve de commercialisation (Vidéogramme - PANORAMA)", showFor: ["videoclip"] },
      { key: "ciChkHyperlienField", label: "Hyperlien vers une copie du clip numérique", showFor: ["videoclip"] },
      { key: "ciChkContratsDiffField", label: "Contrats de diffusion ou de location de salle obtenus", showFor: ["spectacle"] },
      { key: "ciChkCalendrierField", label: "Calendrier final", showFor: ["spectacle"] },
      { key: "ciChkHistoriqueField", label: "Historique et brève description du projet", showFor: ["spectacle"] },
      { key: "ciChkPiecesField", label: "Liste des pièces interprétées avec noms des auteurs/compositeurs", showFor: ["spectacle"] },
      { key: "ciChkPromoField", label: "Matériel promotionnel avec logos", showFor: ["spectacle"] },
    ],
  },
  {
    title: "Information complémentaire",
    stack: true, // consecutive `stack` sections share one column, one above the other
    fields: [
      { key: "ciLienGabaritsField", label: "Lien vers gabarits CI" },
      { key: "ciCanalField", label: "Canal associé", wide: true },
    ],
  },
  {
    title: "Certificat",
    stack: true,
    fields: [{ key: "ciCertificatField", label: "Certificat (PDF)", wide: true, preview: true }],
  },
];

// Grid items: consecutive `stack` sections (with fields) grouped into one column.
function layoutSections(sections) {
  const items = [];
  for (const s of sections) {
    if (s.stack && !s.fields.length) continue;
    const last = items[items.length - 1];
    if (s.stack && last?.stack) last.stack.push(s);
    else items.push(s.stack ? { key: s.title, stack: [s] } : s);
  }
  return items;
}

// A link field (e.g. the project's Dropbox folder) shown as a button opening its URL
// in a popup window. The input only shows while the field is empty, or after a click
// on the pencil to change the link.
function LinkPopupField({ record, field, base, canEdit, onSave }) {
  const [blocked, setBlocked] = useState(false);
  const [editing, setEditing] = useState(false);
  const url = (record.getCellValueAsString(field) || "").trim();
  if (!url || editing) {
    return (
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <FieldEditor
            record={record}
            field={field}
            base={base}
            canEdit={canEdit}
            onSave={async (fld, value) => { await onSave(fld, value); setEditing(false); }}
          />
        </div>
        {editing && (
          <button
            type="button"
            // mousedown would blur the input first, which saves the draft: Annuler must not.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setEditing(false)}
            className="text-sm text-gray-500 dark:text-gray-400 hover:underline mt-2">
            Annuler
          </button>
        )}
      </div>
    );
  }
  const open = () => {
    const w = window.open(url, "lien-db", "popup,width=1100,height=800");
    setBlocked(!w);
  };
  return (
    <div className="flex items-center gap-2 text-sm">
      <button
        type="button"
        onClick={open}
        className="inline-flex items-center gap-1.5 text-base px-3 py-1.5 rounded-md bg-blue-blue text-white hover:opacity-90"
      >
        <ArrowSquareOutIcon size={16} /> Ouvrir le dossier
      </button>
      {canEdit && (
        <button type="button" onClick={() => setEditing(true)} title="Modifier le lien" className="p-1.5 rounded-md text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-600">
          <PencilSimpleIcon size={16} />
        </button>
      )}
      {blocked && <span className="text-red-redDark1">Pop-up bloqué par le navigateur</span>}
    </div>
  );
}

// Attachment field shown as previews: Airtable's thumbnail of each file (PDF first
// page, image), opening the file in a popup on click. Files are added through the
// expanded record (an extension can't upload).
function AttachmentPreview({ record, field, canEdit }) {
  const files = record.getCellValue(field) || [];
  return (
    <div className="space-y-3">
      {files.map((f) => {
        const thumb = f.thumbnails?.large?.url || f.thumbnails?.full?.url || null;
        return (
          <button
            key={f.id}
            type="button"
            onClick={() => window.open(f.url, "certificat", "popup,width=1000,height=900")}
            title="Ouvrir le fichier"
            className="block w-full max-w-xs text-left rounded-md border border-gray-200 dark:border-gray-600 overflow-hidden hover:border-blue-400"
          >
            {thumb ? (
              <img src={thumb} alt={f.filename} className="w-full max-h-[320px] object-contain bg-gray-50 dark:bg-gray-800" />
            ) : (
              <div className="flex items-center justify-center h-32 bg-gray-50 dark:bg-gray-800 text-gray-400">
                <PaperclipIcon size={28} />
              </div>
            )}
            <div className="flex items-center gap-1 px-2 py-1 text-sm text-gray-600 dark:text-gray-300 border-t border-gray-200 dark:border-gray-600">
              <PaperclipIcon size={14} className="shrink-0" /> <span className="truncate">{f.filename}</span>
            </div>
          </button>
        );
      })}
      {!files.length && <div className="text-base text-gray-400">Aucun fichier</div>}
      {canEdit && (
        <button type="button" onClick={() => expandRecord(record)} className="text-sm text-gray-500 dark:text-gray-400 hover:underline">
          {files.length ? "Gérer les fichiers" : "Ajouter un fichier"}
        </button>
      )}
    </div>
  );
}

function EtapeStepper({ record, field, base, canEdit, onSave }) {
  const choices = getFieldChoices(field, base) || [];
  const current = record.getCellValue(field)?.name || "";
  const idx = choices.findIndex((c) => c.name === current);
  return (
    <div className="flex flex-wrap gap-1">
      {choices.map((c, i) => {
        const done = idx >= 0 && i <= idx;
        return (
          <button
            key={c.id}
            type="button"
            disabled={!canEdit}
            onClick={() => onSave(field, { name: c.name })}
            className={`flex-1 min-w-[120px] text-sm font-medium px-2 py-2 rounded-md border transition-colors ${
              i === idx
                ? "bg-blue-blue text-white border-blue-blue"
                : done
                  ? "bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800"
                  : "bg-white dark:bg-gray-gray700 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-600"
            } ${canEdit ? "hover:border-blue-400 cursor-pointer" : "cursor-default"}`}
          >
            {i + 1}. {c.name}
          </button>
        );
      })}
    </div>
  );
}

function DepensesSection({ cfg, canalId, type, rules }) {
  if (!cfg.depensesTable || !cfg.depCanalField || !cfg.depCompteField || !cfg.comptesTable) {
    return (
      <Message title="Dépenses non configurées">
        Choisissez la table Dépenses (lien Canaux, Comptes, Montant) et la table Comptes dans les réglages de l’extension.
      </Message>
    );
  }
  if (!canalId) return <Message>Aucun canal lié à cette ligne.</Message>;
  return <DepensesContent cfg={cfg} canalId={canalId} type={type} rules={rules} />;
}

function DepensesContent({ cfg, canalId, type, rules }) {
  const depenses = useRecords(cfg.depensesTable);
  const comptesById = useComptesById(cfg.comptesTable, cfg.comptesNumeroField);
  const data = useMemo(
    () => getCanalDepenses({ canalId, type, records: depenses, cfg, comptesById, rules }),
    [canalId, type, depenses, cfg, comptesById, rules]
  );
  const [showLines, setShowLines] = useState(true);

  return (
    <div className="space-y-3">
      {rules.error && <Message tone="red" title="Filtres de dépenses">{rules.error}</Message>}
      {!rules.configured && !rules.error && (
        <div className="flex items-center gap-2 text-base text-orange-700 dark:text-orange-300">
          <WarningIcon size={16} /> Filtres de comptes non configurés : toutes les dépenses du canal sont affichées.
        </div>
      )}
      {rules.configured && data.horsFiltre > 0 && (
        <div className="text-sm text-gray-500 dark:text-gray-400">
          {data.horsFiltre} dépense{data.horsFiltre > 1 ? "s" : ""} du canal hors des comptes retenus pour ce type.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.categories.map((cat) => (
          <div key={cat.name} className="border border-gray-200 dark:border-gray-600 rounded-lg p-3">
            <div className="flex justify-between font-semibold mb-1">
              <span>{cat.name === "—" ? "Toutes les dépenses" : cat.name}</span>
              <span className="tabular-nums">{fmtCurrency(cat.total)}</span>
            </div>
            {cat.comptes.map((c) => (
              <div key={c.name} className="flex justify-between text-sm text-gray-600 dark:text-gray-300">
                <span className="truncate mr-2">{c.name}</span>
                <span className="tabular-nums shrink-0">{fmtCurrency(c.total)}</span>
              </div>
            ))}
          </div>
        ))}
        <div className="border-2 border-blue-200 dark:border-blue-800 rounded-lg p-3 flex flex-col justify-center">
          <div className="text-sm uppercase text-gray-500 dark:text-gray-400">Total des dépenses retenues</div>
          <div className="text-2xl font-bold tabular-nums">{fmtCurrency(data.total)}</div>
          <div className="text-sm text-gray-500 dark:text-gray-400">{data.lignes.length} ligne{data.lignes.length > 1 ? "s" : ""}</div>
        </div>
      </div>

      {data.lignes.length > 0 && (
        <div>
          <button type="button" className="text-base text-blue-600 dark:text-blue-300 hover:underline mb-2" onClick={() => setShowLines((s) => !s)}>
            {showLines ? "Masquer le détail" : "Afficher le détail"}
          </button>
          {showLines && (
            <div className="overflow-x-auto border border-gray-200 dark:border-gray-600 rounded-lg">
              <table className="w-full text-base min-w-[700px]">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-gray800 text-left text-gray-700 dark:text-gray-200">
                    <th className="px-3 py-2 w-[100px]">Date</th>
                    <th className="px-3 py-2">Compte</th>
                    {rules.configured && <th className="px-3 py-2">Catégorie</th>}
                    <th className="px-3 py-2">Fournisseur</th>
                    <th className="px-3 py-2">Notes</th>
                    <th className="px-3 py-2 text-right w-[120px]">Montant</th>
                    <th className="w-[32px]" />
                  </tr>
                </thead>
                <tbody>
                  {data.lignes.map((l) => (
                    <tr
                      key={l.id}
                      onClick={() => expandRecord(l.record)}
                      className="border-t border-gray-100 dark:border-gray-600 hover:bg-blue-50 dark:hover:bg-gray-600 cursor-pointer"
                    >
                      <td className="px-3 py-1.5 whitespace-nowrap">{l.date || "—"}</td>
                      <td className="px-3 py-1.5">{l.compte}</td>
                      {rules.configured && <td className="px-3 py-1.5">{l.categorie}</td>}
                      <td className="px-3 py-1.5">{l.fournisseur || "—"}</td>
                      <td className="px-3 py-1.5 truncate max-w-[260px]" title={l.notes}>{l.notes || "—"}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtCurrency(l.montant)}</td>
                      <td className="px-2 text-gray-400"><ArrowSquareOutIcon size={14} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {data.lignes.length === 0 && <div className="text-base text-gray-400">Aucune dépense retenue pour ce canal.</div>}
    </div>
  );
}

export default function CreditDetail({ base, record, cfg, canEdit, rules, onBack }) {
  const [saveError, setSaveError] = useState(null);
  const type = cellText(record, cfg.ciTypeField);
  const canalId = linkedIds(record, cfg.ciCanalField)[0] || null;
  const canalName = record.getCellValue(cfg.ciCanalField)?.[0]?.name || "";

  const save = async (field, value) => {
    setSaveError(null);
    try {
      const fields = { [field.id]: value };
      // Keep the primary "Nom" in sync when exercice or type changes.
      if (cfg.ciNomField && cfg.ciNomField.config.type === "singleLineText" && (field.id === cfg.ciExerciceField?.id || field.id === cfg.ciTypeField?.id)) {
        const exercice = field.id === cfg.ciExerciceField?.id ? value : cellNumber(record, cfg.ciExerciceField);
        const t = field.id === cfg.ciTypeField?.id ? value?.name || value || "" : type;
        fields[cfg.ciNomField.id] = buildNom(exercice, t, canalName);
      }
      await cfg.creditsTable.updateRecordAsync(record, fields);
    } catch (e) {
      console.error(e);
      setSaveError(e.message || String(e));
    }
  };

  const typeNorm = normalize(type);
  const matches = (parts) => parts.some((s) => typeNorm.includes(normalize(s)));
  const visibleFor = (f) => (!f.showFor || matches(f.showFor)) && !(f.hideFor && matches(f.hideFor));

  const sections = useMemo(() => {
    return DETAIL_SECTIONS.map((s) => ({
      ...s,
      fields: s.fields
        .map((f) => {
          if (!f.group) return cfg[f.key] && visibleFor(f) ? { ...f, id: f.key, field: cfg[f.key] } : null;
          const group = f.group.filter((g) => cfg[g.key] && visibleFor(g)).map((g) => ({ ...g, id: g.key, field: cfg[g.key] }));
          return group.length ? { ...f, id: f.key, group } : null;
        })
        .filter(Boolean),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, typeNorm]);

  const renderSection = (section) => {
    if (section.team) {
      return (
        <div key={section.title} className={`bg-white dark:bg-gray-gray700 rounded-lg shadow-sm border border-gray-200 dark:border-gray-600 p-4 ${section.full ? "lg:col-span-2" : ""}`}>
          <EquipeSection
            title={section.title}
            base={base}
            cfg={cfg}
            canalId={canalId}
            prefix={typeNorm.includes("spectacle") ? "eqSpec" : "eqEnr"}
            teamType={typeNorm.includes("videoclip") ? "Vidéoclips" : "Enregistrements"}
          />
        </div>
      );
    }
    if (!section.fields.length) return null;
    return (
      <div key={section.title} className={`bg-white dark:bg-gray-gray700 rounded-lg shadow-sm border border-gray-200 dark:border-gray-600 p-4 ${section.full ? "lg:col-span-2" : ""}`}>
        <div className="text-sm font-semibold uppercase text-gray-500 dark:text-gray-400 mb-3">{section.title}</div>
        {section.checklist ? (
          <div className="space-y-2">
            {section.fields.map((f) => (
              <label key={f.id} className={`flex items-start gap-2 text-base ${canEdit ? "cursor-pointer" : ""}`}>
                <span className="mt-0.5">
                  <FieldEditor record={record} field={f.field} base={base} canEdit={canEdit} onSave={save} />
                </span>
                <span>{f.label}</span>
              </label>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
            {section.fields.map((f) =>
              f.group ? (
                <div key={f.id} className="sm:col-span-2 grid grid-cols-2 gap-x-4">
                  {f.group.map((g) => (
                    <div key={g.id}>
                      <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">{g.label}</label>
                      <FieldEditor record={record} field={g.field} base={base} canEdit={canEdit} onSave={save} />
                    </div>
                  ))}
                </div>
              ) : (
                <div key={f.id} className={f.wide ? "sm:col-span-2" : ""}>
                  <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">{f.label}</label>
                  {f.popup ? (
                    <LinkPopupField record={record} field={f.field} base={base} canEdit={canEdit} onSave={save} />
                  ) : f.preview ? (
                    <AttachmentPreview record={record} field={f.field} canEdit={canEdit} />
                  ) : (
                    <FieldEditor record={record} field={f.field} base={base} canEdit={canEdit} onSave={save} />
                  )}
                </div>
              )
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto text-gray-800 dark:text-gray-100">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-base text-blue-600 dark:text-blue-300 hover:underline mb-3">
        <ArrowLeftIcon size={14} /> Retour à la liste
      </button>

      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <div>
          <div className="text-base text-gray-500 dark:text-gray-400">{cellText(record, cfg.ciArtisteField) || "—"}</div>
          <h1 className="text-xl font-display font-bold">
            {cellText(record, cfg.ciTitreField) || canalName || record.name}
            <span className="text-gray-400 font-normal"> · {cellNumber(record, cfg.ciExerciceField) ?? "—"}</span>
          </h1>
        </div>
        <button type="button" onClick={() => expandRecord(record)} className="flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:underline">
          <ArrowSquareOutIcon size={14} /> Ouvrir l’enregistrement
        </button>
      </div>

      {saveError && <div className="mb-3"><Message tone="red" title="Erreur d'enregistrement">{saveError}</Message></div>}
      {!canEdit && <div className="mb-3"><Message>Lecture seule : vous n’avez pas la permission de modifier cette table.</Message></div>}

      {cfg.ciEtapeField && (
        <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm border border-gray-200 dark:border-gray-600 p-4 mb-4">
          <div className="text-sm font-semibold uppercase text-gray-500 dark:text-gray-400 mb-2">Étape</div>
          <EtapeStepper record={record} field={cfg.ciEtapeField} base={base} canEdit={canEdit} onSave={save} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2 mb-4">
        {layoutSections(sections).map((item) =>
          item.stack ? (
            <div key={item.key} className="space-y-4">
              {item.stack.map(renderSection)}
            </div>
          ) : (
            renderSection(item)
          )
        )}
      </div>

      {typeNorm.includes("spectacle") && (
        <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm border border-gray-200 dark:border-gray-600 p-4 mb-4">
          <div className="text-sm font-semibold uppercase text-gray-500 dark:text-gray-400 mb-3">Événements</div>
          <EvenementsSection base={base} cfg={cfg} canalId={canalId} record={record} />
        </div>
      )}

      {/* A type whose rule group has no compte (e.g. "Vidéoclip":{}) doesn't track dépenses. */}
      {!(rules.configured && categoriesForType(rules, type).length === 0) && (
        <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm border border-gray-200 dark:border-gray-600 p-4">
          <div className="text-sm font-semibold uppercase text-gray-500 dark:text-gray-400 mb-3">Dépenses du canal</div>
          <DepensesSection cfg={cfg} canalId={canalId} type={type} rules={rules} />
        </div>
      )}
    </div>
  );
}
