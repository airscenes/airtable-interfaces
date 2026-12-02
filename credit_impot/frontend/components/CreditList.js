import { useMemo, useState } from "react";
import { DownloadSimpleIcon, PlusIcon, CaretUpIcon, CaretDownIcon } from "@phosphor-icons/react";
import { SelectBadge, MultiSelectFilter, selectClass, selectStyle, inputClass } from "./ui";
import { addMonthsISO, cellIsoDate, cellNumber, cellText, fmtCurrency, getColSelect, getFieldChoices, getTodayISO, normalize } from "../utils/helpers";
import { exportCreditsExcel } from "../utils/exportExcel";

const COLUMNS = [
  { key: "exercice", label: "Exercice", className: "w-[80px]" },
  { key: "type", label: "Type", className: "w-[160px]" },
  { key: "artiste", label: "Artiste", className: "w-[180px]" },
  { key: "titre", label: "Titre", className: "" },
  { key: "limite", label: "Limite dépôt SODEC", className: "w-[130px]" },
  { key: "etape", label: "Étape", className: "w-[160px]" },
  { key: "demande", label: "Crédit demandé ($)", className: "w-[130px] text-right" },
  { key: "accepte", label: "Crédit accepté ($)", className: "w-[130px] text-right" },
];

const LIMITE_FILTERS = [
  { value: "", label: "Toutes" },
  { value: "depassee", label: "Dépassée" },
  { value: "6", label: "Dans moins de 6 mois" },
  { value: "12", label: "Dans moins de 12 mois" },
  { value: "vide", label: "Sans date" },
];

const sortValue = (row, key) => {
  if (key === "type" || key === "etape") return row[key].order ?? 999;
  return row[key];
};

function compare(a, b, key, dir) {
  const va = sortValue(a, key);
  const vb = sortValue(b, key);
  const emptyA = va == null || va === "";
  const emptyB = vb == null || vb === "";
  if (emptyA && emptyB) return 0;
  if (emptyA) return 1; // empties always last
  if (emptyB) return -1;
  const r = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "fr");
  return dir === "asc" ? r : -r;
}

export default function CreditList({ base, records, cfg, createBlocker, onOpen, onNew }) {
  const today = getTodayISO();
  const typeChoices = useMemo(() => getFieldChoices(cfg.ciTypeField, base) || [], [cfg.ciTypeField, base]);
  const etapeChoices = useMemo(() => getFieldChoices(cfg.ciEtapeField, base) || [], [cfg.ciEtapeField, base]);
  // The last étape ("Encaissé et fermé") closes the file: its deadline is no longer flagged.
  const closedEtape = etapeChoices.length ? etapeChoices[etapeChoices.length - 1].name : null;

  const rows = useMemo(
    () =>
      (records || []).map((rec) => {
        const type = getColSelect(rec, cfg.ciTypeField, base);
        const etape = getColSelect(rec, cfg.ciEtapeField, base);
        return {
          id: rec.id,
          exercice: cellNumber(rec, cfg.ciExerciceField),
          type: { ...type, order: typeChoices.findIndex((c) => c.name === type.text) },
          artiste: cellText(rec, cfg.ciArtisteField),
          titre: cellText(rec, cfg.ciTitreField),
          limite: cellIsoDate(rec, cfg.ciLimiteField),
          etape: { ...etape, order: etapeChoices.findIndex((c) => c.name === etape.text) },
          demande: cellNumber(rec, cfg.ciDemandeField),
          accepte: cellNumber(rec, cfg.ciAccepteField),
        };
      }),
    [records, cfg, base, typeChoices, etapeChoices]
  );

  const [fExercice, setFExercice] = useState(new Set());
  const [fType, setFType] = useState(new Set());
  const [fArtiste, setFArtiste] = useState(new Set());
  const [fTitre, setFTitre] = useState("");
  const [fLimite, setFLimite] = useState("");
  const [fEtape, setFEtape] = useState(new Set());
  const [sort, setSort] = useState({ key: "limite", dir: "asc" });
  const [exporting, setExporting] = useState(false);

  const exerciceOptions = useMemo(
    () =>
      Array.from(new Set(rows.map((r) => r.exercice).filter((v) => v != null)))
        .sort((a, b) => b - a)
        .map((v) => ({ value: String(v), label: String(v) })),
    [rows]
  );
  const artisteOptions = useMemo(
    () =>
      Array.from(new Set(rows.map((r) => r.artiste).filter(Boolean)))
        .sort((a, b) => a.localeCompare(b, "fr"))
        .map((v) => ({ value: v, label: v })),
    [rows]
  );
  const typeOptions = typeChoices.map((c) => ({ value: c.name, label: c.name }));
  const etapeOptions = etapeChoices.map((c) => ({ value: c.name, label: c.name }));

  const visible = useMemo(() => {
    const titre = normalize(fTitre.trim());
    const out = rows.filter((r) => {
      if (fExercice.size && !fExercice.has(String(r.exercice))) return false;
      if (fType.size && !fType.has(r.type.text)) return false;
      if (fArtiste.size && !fArtiste.has(r.artiste)) return false;
      if (titre && !normalize(r.titre).includes(titre)) return false;
      if (fEtape.size && !fEtape.has(r.etape.text)) return false;
      if (fLimite === "vide" && r.limite) return false;
      if (fLimite === "depassee" && !(r.limite && r.limite < today)) return false;
      if ((fLimite === "6" || fLimite === "12") && !(r.limite && r.limite >= today && r.limite <= addMonthsISO(today, Number(fLimite)))) return false;
      return true;
    });
    return out.sort((a, b) => compare(a, b, sort.key, sort.dir));
  }, [rows, fExercice, fType, fArtiste, fTitre, fEtape, fLimite, sort, today]);

  const totals = useMemo(
    () => visible.reduce((t, r) => ({ demande: t.demande + (r.demande || 0), accepte: t.accepte + (r.accepte || 0) }), { demande: 0, accepte: 0 }),
    [visible]
  );

  const hasFilters = fExercice.size || fType.size || fArtiste.size || fTitre || fLimite || fEtape.size;
  const clearFilters = () => {
    setFExercice(new Set());
    setFType(new Set());
    setFArtiste(new Set());
    setFTitre("");
    setFLimite("");
    setFEtape(new Set());
  };

  const toggleSort = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  const limiteClass = (r) => {
    if (!r.limite || r.etape.text === closedEtape) return "";
    if (r.limite < today) return "text-red-600 dark:text-red-400 font-semibold";
    if (r.limite <= addMonthsISO(today, 6)) return "text-orange-600 dark:text-orange-400 font-semibold";
    return "";
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportCreditsExcel(
        visible.map((r) => ({
          exercice: r.exercice,
          type: r.type.text,
          artiste: r.artiste,
          titre: r.titre,
          limite: r.limite,
          etape: r.etape.text,
          demande: r.demande,
          accepte: r.accepte,
        })),
        `credits-impot_${today}.xlsx`
      );
    } catch (e) {
      console.error(e);
      alert(`Erreur lors de l'export : ${e.message}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h1 className="text-xl font-display font-bold text-gray-800 dark:text-gray-100">Crédits d’impôt</h1>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || visible.length === 0}
            className="flex items-center gap-1.5 text-base px-3 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-gray700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50"
          >
            <DownloadSimpleIcon size={16} /> {exporting ? "Export…" : "Excel"}
          </button>
          <button
            type="button"
            onClick={onNew}
            disabled={!!createBlocker}
            title={createBlocker || "Créer un crédit d’impôt"}
            className="flex items-center gap-1.5 text-base px-3 py-1.5 rounded-md bg-blue-blue text-white hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <PlusIcon size={16} weight="bold" /> Nouveau crédit
          </button>
        </div>
      </div>

      {createBlocker && (
        <div className="text-base text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-900/30 rounded-md px-3 py-2 mb-4">
          Bouton « Nouveau crédit » désactivé : {createBlocker}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <MultiSelectFilter label="Exercice" options={exerciceOptions} selected={fExercice} onChange={setFExercice} />
        <MultiSelectFilter label="Type" options={typeOptions} selected={fType} onChange={setFType} />
        <MultiSelectFilter label="Artiste" options={artisteOptions} selected={fArtiste} onChange={setFArtiste} />
        <input
          type="search"
          value={fTitre}
          onChange={(e) => setFTitre(e.target.value)}
          placeholder="Titre…"
          className={`${inputClass} w-44`}
        />
        <select value={fLimite} onChange={(e) => setFLimite(e.target.value)} className={selectClass} style={selectStyle}>
          {LIMITE_FILTERS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.value ? `Limite : ${o.label}` : "Limite : Toutes"}
            </option>
          ))}
        </select>
        <MultiSelectFilter label="Étape" options={etapeOptions} selected={fEtape} onChange={setFEtape} />
        {hasFilters ? (
          <button type="button" onClick={clearFilters} className="text-base text-blue-600 dark:text-blue-300 hover:underline ml-1">
            Effacer les filtres
          </button>
        ) : null}
        <span className="text-base text-gray-500 dark:text-gray-400 ml-auto">
          {visible.length} / {rows.length} lignes
        </span>
      </div>

      <div className="overflow-x-auto bg-white dark:bg-gray-gray700 rounded-lg shadow-sm border border-gray-200 dark:border-gray-600">
        <table className="w-full text-base table-fixed min-w-[1000px]">
          <thead>
            <tr className="bg-gray-50 dark:bg-gray-gray800 border-b border-gray-200 dark:border-gray-600">
              {COLUMNS.map((c) => (
                <th
                  key={c.key}
                  onClick={() => toggleSort(c.key)}
                  className={`px-3 py-2 font-semibold text-gray-700 dark:text-gray-200 cursor-pointer select-none text-left ${c.className}`}
                >
                  <span className="inline-flex items-center gap-1">
                    {c.label}
                    {sort.key === c.key && (sort.dir === "asc" ? <CaretUpIcon size={12} /> : <CaretDownIcon size={12} />)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length} className="px-3 py-8 text-center text-gray-400">
                  Aucun crédit d’impôt{hasFilters ? " pour ces filtres" : ""}.
                </td>
              </tr>
            )}
            {visible.map((r) => (
              <tr
                key={r.id}
                onClick={() => onOpen(r.id)}
                className="border-b border-gray-100 dark:border-gray-600 cursor-pointer hover:bg-blue-50 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-100"
              >
                <td className="px-3 py-2">{r.exercice ?? "—"}</td>
                <td className="px-3 py-2"><SelectBadge value={r.type} /></td>
                <td className="px-3 py-2 truncate" title={r.artiste}>{r.artiste || "—"}</td>
                <td className="px-3 py-2 truncate" title={r.titre}>{r.titre || "—"}</td>
                <td className={`px-3 py-2 ${limiteClass(r)}`}>{r.limite || "—"}</td>
                <td className="px-3 py-2"><SelectBadge value={r.etape} /></td>
                <td className="px-3 py-2 text-right tabular-nums">{r.demande != null ? fmtCurrency(r.demande) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.accepte != null ? fmtCurrency(r.accepte) : "—"}</td>
              </tr>
            ))}
          </tbody>
          {visible.length > 0 && (
            <tfoot>
              <tr className="bg-gray-50 dark:bg-gray-gray800 font-semibold text-gray-800 dark:text-gray-100">
                <td colSpan={6} className="px-3 py-2 text-right">Total</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtCurrency(totals.demande)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtCurrency(totals.accepte)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
