import { useMemo, useState } from "react";
import { useRecords } from "@airtable/blocks/interface/ui";
import { FieldType } from "@airtable/blocks/interface/models";
import { inputClass, selectClass, selectStyle } from "./ui";
import { cellNumber, getFieldChoices, linkedIds, normalize } from "../utils/helpers";

// Name written in the primary field (the API can't create a formula primary field).
export const buildNom = (exercice, type, canalName) => [exercice, type, canalName].filter((x) => x != null && x !== "").join(" - ");

// Value to write in a single select field, or plain text otherwise.
export function selectWriteValue(field, name) {
  if (!field || !name) return null;
  return field.config.type === FieldType.SINGLE_SELECT ? { name } : name;
}

export default function NewCreditForm({ base, cfg, creditRecords, onCancel, onCreated }) {
  const canaux = useRecords(cfg.canauxTable);
  const typeChoices = getFieldChoices(cfg.ciTypeField, base) || [];
  const etapeChoices = getFieldChoices(cfg.ciEtapeField, base) || [];

  const [search, setSearch] = useState("");
  const [canal, setCanal] = useState(null);
  const [exercice, setExercice] = useState(String(new Date().getFullYear()));
  const [type, setType] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const matches = useMemo(() => {
    const q = normalize(search.trim());
    const list = (canaux || []).filter((c) => {
      if (cfg.canauxInactifField && c.getCellValue(cfg.canauxInactifField)) return false;
      return !q || normalize(c.name).includes(q);
    });
    return list.sort((a, b) => a.name.localeCompare(b.name, "fr")).slice(0, 50);
  }, [canaux, search, cfg.canauxInactifField]);

  const exerciceNum = parseInt(exercice, 10);
  const duplicate = useMemo(
    () =>
      canal &&
      !isNaN(exerciceNum) &&
      (creditRecords || []).some(
        (r) => linkedIds(r, cfg.ciCanalField).includes(canal.id) && cellNumber(r, cfg.ciExerciceField) === exerciceNum && (!type || r.getCellValueAsString(cfg.ciTypeField) === type)
      ),
    [canal, exerciceNum, type, creditRecords, cfg]
  );

  const canSubmit = canal && !isNaN(exerciceNum) && type && !saving;

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const fields = {
        [cfg.ciCanalField.id]: [{ id: canal.id }],
        [cfg.ciExerciceField.id]: exerciceNum,
        [cfg.ciTypeField.id]: selectWriteValue(cfg.ciTypeField, type),
      };
      if (cfg.ciEtapeField && etapeChoices.length) fields[cfg.ciEtapeField.id] = selectWriteValue(cfg.ciEtapeField, etapeChoices[0].name);
      if (cfg.ciNomField && cfg.ciNomField.config.type === FieldType.SINGLE_LINE_TEXT) {
        fields[cfg.ciNomField.id] = buildNom(exerciceNum, type, canal.name);
      }
      const id = await cfg.creditsTable.createRecordAsync(fields);
      onCreated(id);
    } catch (e) {
      console.error(e);
      setError(e.message || String(e));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 bg-black/40 flex items-start justify-center p-4 overflow-auto" onMouseDown={onCancel}>
      <div
        className="bg-white dark:bg-gray-gray700 rounded-lg shadow-xl w-full max-w-lg mt-12 p-5 text-gray-800 dark:text-gray-100"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-bold mb-4">Nouveau crédit d’impôt</h2>

        <label className="block text-sm font-medium uppercase text-gray-500 dark:text-gray-400 mb-1">Canal</label>
        {canal ? (
          <div className="flex items-center justify-between gap-2 border border-blue-300 dark:border-blue-500 rounded-md px-3 py-2 mb-4 text-base">
            <span className="truncate">{canal.name}</span>
            <button type="button" className="text-blue-600 dark:text-blue-300 text-sm hover:underline shrink-0" onClick={() => setCanal(null)}>
              Changer
            </button>
          </div>
        ) : (
          <div className="mb-4">
            <input
              autoFocus
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un canal…"
              className={`${inputClass} w-full mb-1`}
            />
            <div className="max-h-56 overflow-auto border border-gray-200 dark:border-gray-600 rounded-md">
              {matches.length === 0 && <div className="px-3 py-2 text-base text-gray-400">Aucun canal</div>}
              {matches.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCanal(c)}
                  className="block w-full text-left px-3 py-1.5 text-base hover:bg-blue-50 dark:hover:bg-gray-600 truncate"
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 mb-4">
          <div>
            <label className="block text-sm font-medium uppercase text-gray-500 dark:text-gray-400 mb-1">Exercice</label>
            <input type="number" value={exercice} onChange={(e) => setExercice(e.target.value)} className={`${inputClass} w-full`} />
          </div>
          <div>
            <label className="block text-sm font-medium uppercase text-gray-500 dark:text-gray-400 mb-1">Type</label>
            <select value={type} onChange={(e) => setType(e.target.value)} className={`${selectClass} w-full`} style={selectStyle}>
              <option value="">— Choisir —</option>
              {typeChoices.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {duplicate && (
          <div className="text-base text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-900/30 rounded-md px-3 py-2 mb-3">
            Un crédit existe déjà pour ce canal, cet exercice et ce type.
          </div>
        )}
        {error && <div className="text-base text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/30 rounded-md px-3 py-2 mb-3">{error}</div>}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="text-base px-3 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-600">
            Annuler
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="text-base px-3 py-1.5 rounded-md bg-blue-blue text-white hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Création…" : "Créer"}
          </button>
        </div>
      </div>
    </div>
  );
}
