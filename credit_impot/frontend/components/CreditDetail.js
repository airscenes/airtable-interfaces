import { useMemo, useState } from "react";
import { expandRecord, useRecords } from "@airtable/blocks/interface/ui";
import { ArrowLeftIcon, ArrowSquareOutIcon, WarningIcon } from "@phosphor-icons/react";
import FieldEditor from "./FieldEditor";
import { Message } from "./ui";
import { buildNom } from "./NewCreditForm";
import { cellNumber, cellText, fmtCurrency, getFieldChoices, linkedIds, normalize } from "../utils/helpers";
import { categoriesForType, getCanalDepenses, useComptesById } from "../utils/depenses";

// Fields of the fiche, in display order. `key` = custom property of the field;
// `showFor` (optional) = parts of the Type names the field applies to (accents / case ignored),
// e.g. ["spectacle"] → only for Spectacle - Phase 1-3. `wide` = full row.
const DETAIL_SECTIONS = [
  {
    title: "Identification",
    fields: [
      { key: "ciExerciceField", label: "Exercice" },
      { key: "ciTypeField", label: "Type" },
      { key: "ciDateRefField", label: "Date de référence (sortie / dernière représentation)" },
      { key: "ciLimiteField", label: "Limite dépôt SODEC" },
    ],
  },
  {
    title: "Montants",
    fields: [
      { key: "ciDemandeField", label: "Crédit demandé" },
      { key: "ciAccepteField", label: "Crédit accepté" },
    ],
  },
  {
    title: "Suivi",
    fields: [{ key: "ciNotesField", label: "Notes", wide: true }],
  },
];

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
            className={`flex-1 min-w-[120px] text-xs font-medium px-2 py-2 rounded-md border transition-colors ${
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
        <div className="flex items-center gap-2 text-sm text-orange-700 dark:text-orange-300">
          <WarningIcon size={16} /> Filtres de comptes non configurés : toutes les dépenses du canal sont affichées.
        </div>
      )}
      {rules.configured && data.horsFiltre > 0 && (
        <div className="text-xs text-gray-500 dark:text-gray-400">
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
              <div key={c.name} className="flex justify-between text-xs text-gray-600 dark:text-gray-300">
                <span className="truncate mr-2">{c.name}</span>
                <span className="tabular-nums shrink-0">{fmtCurrency(c.total)}</span>
              </div>
            ))}
          </div>
        ))}
        <div className="border-2 border-blue-200 dark:border-blue-800 rounded-lg p-3 flex flex-col justify-center">
          <div className="text-xs uppercase text-gray-500 dark:text-gray-400">Total des dépenses retenues</div>
          <div className="text-2xl font-bold tabular-nums">{fmtCurrency(data.total)}</div>
          <div className="text-xs text-gray-500 dark:text-gray-400">{data.lignes.length} ligne{data.lignes.length > 1 ? "s" : ""}</div>
        </div>
      </div>

      {data.lignes.length > 0 && (
        <div>
          <button type="button" className="text-sm text-blue-600 dark:text-blue-300 hover:underline mb-2" onClick={() => setShowLines((s) => !s)}>
            {showLines ? "Masquer le détail" : "Afficher le détail"}
          </button>
          {showLines && (
            <div className="overflow-x-auto border border-gray-200 dark:border-gray-600 rounded-lg">
              <table className="w-full text-sm min-w-[700px]">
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
      {data.lignes.length === 0 && <div className="text-sm text-gray-400">Aucune dépense retenue pour ce canal.</div>}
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
  const visibleFor = (f) => !f.showFor || f.showFor.some((s) => typeNorm.includes(normalize(s)));

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto text-gray-800 dark:text-gray-100">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm text-blue-600 dark:text-blue-300 hover:underline mb-3">
        <ArrowLeftIcon size={14} /> Retour à la liste
      </button>

      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <div>
          <div className="text-sm text-gray-500 dark:text-gray-400">{cellText(record, cfg.ciArtisteField) || "—"}</div>
          <h1 className="text-xl font-display font-bold">
            {cellText(record, cfg.ciTitreField) || canalName || record.name}
            <span className="text-gray-400 font-normal"> · {cellNumber(record, cfg.ciExerciceField) ?? "—"}</span>
          </h1>
        </div>
        <button type="button" onClick={() => expandRecord(record)} className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400 hover:underline">
          <ArrowSquareOutIcon size={14} /> Ouvrir l’enregistrement
        </button>
      </div>

      {saveError && <div className="mb-3"><Message tone="red" title="Erreur d'enregistrement">{saveError}</Message></div>}
      {!canEdit && <div className="mb-3"><Message>Lecture seule : vous n’avez pas la permission de modifier cette table.</Message></div>}

      {cfg.ciEtapeField && (
        <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm border border-gray-200 dark:border-gray-600 p-4 mb-4">
          <div className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400 mb-2">Étape</div>
          <EtapeStepper record={record} field={cfg.ciEtapeField} base={base} canEdit={canEdit} onSave={save} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2 mb-4">
        {DETAIL_SECTIONS.map((section) => {
          const fields = section.fields.filter((f) => cfg[f.key] && visibleFor(f));
          if (!fields.length) return null;
          return (
            <div key={section.title} className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm border border-gray-200 dark:border-gray-600 p-4">
              <div className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400 mb-3">{section.title}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
                {fields.map((f) => (
                  <div key={f.key} className={f.wide ? "sm:col-span-2" : ""}>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">{f.label}</label>
                    <FieldEditor record={record} field={cfg[f.key]} base={base} canEdit={canEdit} onSave={save} />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* A type whose rule group has no compte (e.g. "Vidéoclip":{}) doesn't track dépenses. */}
      {!(rules.configured && categoriesForType(rules, type).length === 0) && (
        <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm border border-gray-200 dark:border-gray-600 p-4">
          <div className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400 mb-3">Dépenses du canal</div>
          <DepensesSection cfg={cfg} canalId={canalId} type={type} rules={rules} />
        </div>
      )}
    </div>
  );
}
