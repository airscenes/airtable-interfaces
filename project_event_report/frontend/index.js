import { useState, useMemo, useEffect, Fragment } from "react";
import {
  initializeBlock,
  useBase,
  useRecords,
  useCustomProperties,
  expandRecord,
} from "@airtable/blocks/interface/ui";

// --- Template resolution config (Templates base) ---
// PAT is sourced from a custom property (templatesPat) to keep it out of git.
const TEMPLATES_BASE_ID = "apphGYreLd5WZaeSS";
const TEMPLATES_TABLE_ID = "tbl3Qced30p2bDtu0";
const TEMPLATES_BASE_ID_FIELD = "base_id";
const TEMPLATES_ATTACHMENT_FIELD = "template_rapport_spectacles";

async function fetchTemplateUrlForBase(workingBaseId, pat) {
  if (!pat) throw new Error("PAT manquant (custom property templatesPat)");
  const url = new URL(`https://api.airtable.com/v0/${TEMPLATES_BASE_ID}/${TEMPLATES_TABLE_ID}`);
  url.searchParams.set("filterByFormula", `{${TEMPLATES_BASE_ID_FIELD}}="${workingBaseId}"`);
  url.searchParams.set("maxRecords", "1");
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${pat}` },
  });
  if (!res.ok) throw new Error(`Templates base ${res.status} ${res.statusText}`);
  const data = await res.json();
  const rec = data.records?.[0];
  if (!rec) throw new Error(`Aucun template trouvé pour base_id=${workingBaseId}`);
  const att = rec.fields?.[TEMPLATES_ATTACHMENT_FIELD];
  const tplUrl = Array.isArray(att) && att[0] ? att[0].url : null;
  if (!tplUrl) throw new Error("Champ template vide sur le record client");
  return tplUrl;
}
import { EventReportsPanel } from "./eventReports";
import { parseIsoParts, readDateIso, isBeforePeriod, filterForPeriod, filterLinesForReport, belongsToSpectacle } from "./periodFilters";
import "./style.css";

// --- Helpers ---

const MONTHS_FR = [
  "Janvier","Février","Mars","Avril","Mai","Juin",
  "Juillet","Août","Septembre","Octobre","Novembre","Décembre",
];

// Kind of a numeric field, from its type (or its result type for formulas/rollups/lookups):
// "currency" | "percent" | "number". Only currency fields get a "$" (not ticket counts).
function numberKind(field) {
  const type = field?.options?.result?.type || field?.type;
  if (type === "currency") return "currency";
  if (type === "percent") return "percent";
  return "number";
}

const fmtNumber = (v) =>
  v == null || (typeof v === "number" && isNaN(v))
    ? "—"
    : Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 2 });

// Percent fields store a fraction (0.15 = 15 %).
const fmtByKind = (v, kind) =>
  kind === "currency" ? fmtCurrency(v) : kind === "percent" ? `${fmtNumber(v * 100)} %` : fmtNumber(v);

const fmtCurrency = (v) =>
  v == null || (typeof v === "number" && isNaN(v))
    ? "—"
    : `${Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} $`;

function monthIsoDate(year, monthIdx) {
  const mm = String(monthIdx).padStart(2, "0");
  return `${year}-${mm}-01`;
}

function getInitials(name) {
  if (!name) return "?";
  const words = name.trim().split(/\s+/);
  if (words.length === 1) return words[0].charAt(0).toUpperCase();
  return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
}

function resolveLinkedIds(rec, linkField) {
  if (!rec || !linkField) return [];
  const v = rec.getCellValue(linkField);
  if (!Array.isArray(v)) return [];
  return v.map((l) => l.id);
}

// Resolve a field by name (case-insensitive), trying each name in order until one matches.
// Note: only fields marked Visible in the extension's Données panel are present in table.fields.
function findFieldByName(table, ...names) {
  if (!table) return null;
  for (const n of names) {
    const f = table.fields.find((fld) => fld.name.toLowerCase() === n.toLowerCase());
    if (f) return f;
  }
  return null;
}

// --- Custom Properties Definition ---

function getCustomProperties(base) {
  const tables = base.tables;
  const findTable = (...keywords) =>
    tables.find((t) =>
      keywords.some((k) => t.name.toLowerCase().includes(k.toLowerCase())),
    );

  const spectaclesTable = findTable("spectacle") || tables[0];
  const evenementsTable = findTable("événement", "evenement", "event") || tables[0];
  const revenusTable = findTable("revenu") || tables[0];
  const depensesTable = findTable("dépense", "depense") || tables[0];
  const facturesTable = findTable("facture") || tables[0];
  const organismesTable = findTable("organisme") || tables[0];

  const anyField = () => true;

  return [
    // --- Spectacles (entrée) ---
    { key: "spectaclesTable", label: "Table des Spectacles", type: "table" },
    { key: "spectacleImageField", label: "Champ image (Spectacles)", type: "field", table: spectaclesTable, shouldFieldBeAllowed: anyField },
    { key: "spectacleSubtitleField", label: "Champ sous-titre carte (Spectacles)", type: "field", table: spectaclesTable, shouldFieldBeAllowed: anyField },

    // --- Événements ---
    { key: "evenementsTable", label: "Table des Événements", type: "table" },
    { key: "evenementSpectacleIdField", label: "Champ Spectacle ID (Événements, lookup/formula)", type: "field", table: evenementsTable, shouldFieldBeAllowed: anyField },
    { key: "evenementDateField", label: "Champ Date (Événements) — pour tri/filtre", type: "field", table: evenementsTable, shouldFieldBeAllowed: anyField },
    { key: "evenementCachetField", label: "Champ Cachet (Événements) — revenu (laisser vide si le cachet est facturé dans Revenus)", type: "field", table: evenementsTable, shouldFieldBeAllowed: anyField },
    { key: "evenementRemiseField", label: "Champ Remise (Événements) — revenu (laisser vide si la remise est facturée dans Revenus)", type: "field", table: evenementsTable, shouldFieldBeAllowed: anyField },
    { key: "evenementCommissionField", label: "Champ Commission (Événements) — dépense", type: "field", table: evenementsTable, shouldFieldBeAllowed: anyField },
    {
      key: "evenementLabelsCsv",
      label: "Libellés colonnes Événements (CSV, séparés par virgule)",
      type: "string",
      defaultValue: "",
    },
    {
      key: "evenementFieldsCsv",
      label: "Noms de champs Événements (CSV, séparés par virgule, dans le même ordre)",
      type: "string",
      defaultValue: "",
    },

    // --- Revenus (items de facture) ---
    { key: "revenusTable", label: "Table des Revenus (items de facture)", type: "table" },
    { key: "revenusFactureLinkField", label: "Lien Facture (Revenus)", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "revenusDateField", label: "Champ Date (Revenus) — affichage", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "revenusMontantField", label: "Champ Montant (Revenus)", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "revenusCategorieField", label: "Champ Catégorie/Compte (Revenus, single-select)", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "revenusDescriptionField", label: "Champ Description (Revenus, optionnel)", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "revenusTaxesField", label: "Champ Taxes (Revenus, single-select)", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "revenusSpectacleLinkField", label: "Lien Spectacle (Revenus, link direct) — écrit à la saisie", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "revenusSpectacleIdField", label: "Champ Spectacle ID (Revenus, lookup/formula) — pour filtrer", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "revenusTypesExclus", label: "Catégories exclues (Revenus, CSV) — déjà comptées dans les lignes d'événements", type: "string", defaultValue: "Dépôt, Balance, Garantie, Overage" },
    { key: "revenusDateFallbackField", label: "Champ Date de secours (Revenus) — ex. Date de la représentation, si la ligne n'a pas de date", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },

    // --- Dépenses (table Dépenses; without it, dépenses = Revenus with a negative montant) ---
    { key: "depensesTable", label: "Table des Dépenses", type: "table" },
    { key: "depensesSpectacleField", label: "Champ Spectacle (Dépenses, lien/lookup/formula) — pour filtrer", type: "field", table: depensesTable, shouldFieldBeAllowed: anyField },
    { key: "depensesDateField", label: "Champ Date (Dépenses)", type: "field", table: depensesTable, shouldFieldBeAllowed: anyField },
    { key: "depensesDateFallbackField", label: "Champ Date de secours (Dépenses) — ex. Date de la représentation", type: "field", table: depensesTable, shouldFieldBeAllowed: anyField },
    { key: "depensesMontantField", label: "Champ Montant (Dépenses)", type: "field", table: depensesTable, shouldFieldBeAllowed: anyField },
    { key: "depensesCompteField", label: "Champ Compte (Dépenses) — regroupement", type: "field", table: depensesTable, shouldFieldBeAllowed: anyField },
    { key: "depensesDescriptionField", label: "Champ Description (Dépenses, optionnel)", type: "field", table: depensesTable, shouldFieldBeAllowed: anyField },
    { key: "depensesFournisseurField", label: "Champ Fournisseur (Dépenses, optionnel) — colonne du tableau", type: "field", table: depensesTable, shouldFieldBeAllowed: anyField },
    { key: "depensesEvenementLinkField", label: "Lien Représentations (Dépenses) — rapports par événement", type: "field", table: depensesTable, shouldFieldBeAllowed: anyField },

    // --- Templates (master base lookup) ---
    {
      key: "templatesPat",
      label: "PAT lecture base Templates (pat...)",
      type: "string",
      defaultValue: "",
    },

    // --- Factures (dépenses) ---
    { key: "facturesTable", label: "Table des Factures (dépenses)", type: "table" },
    { key: "factureSpectacleLinkField", label: "Lien Spectacle (Factures) — écrit à la saisie", type: "field", table: facturesTable, shouldFieldBeAllowed: anyField },
    { key: "factureDateWriteField", label: "Champ Date (Factures) — écriture", type: "field", table: facturesTable, shouldFieldBeAllowed: anyField },
    { key: "factureDescriptionField", label: "Champ Description (Factures, optionnel)", type: "field", table: facturesTable, shouldFieldBeAllowed: anyField },

    { key: "afficherSaisies", label: "Afficher « Saisies à la volée »", type: "boolean", defaultValue: true },

    // --- États de compte ---
    { key: "etatsTable", label: "Table des États de compte", type: "table" },
    { key: "etatSpectacleLinkField", label: "Lien Spectacle (États de compte)", type: "field", table: tables.find((t) => t.name.toLowerCase().includes("état") || t.name.toLowerCase().includes("etat")) || tables[0], shouldFieldBeAllowed: anyField },
    { key: "etatDateField", label: "Champ Date (États de compte) — mois", type: "field", table: tables.find((t) => t.name.toLowerCase().includes("état") || t.name.toLowerCase().includes("etat")) || tables[0], shouldFieldBeAllowed: anyField },
    { key: "etatAttachmentField", label: "Champ Attachement (États de compte)", type: "field", table: tables.find((t) => t.name.toLowerCase().includes("état") || t.name.toLowerCase().includes("etat")) || tables[0], shouldFieldBeAllowed: anyField },
    { key: "etatTotalRevenusField", label: "Champ Total Revenus (États de compte) — optionnel, vide si calculé par rollup", type: "field", table: tables.find((t) => t.name.toLowerCase().includes("état") || t.name.toLowerCase().includes("etat")) || tables[0], shouldFieldBeAllowed: anyField },
    { key: "etatTotalDepensesField", label: "Champ Total Dépenses (États de compte) — optionnel, vide si calculé par rollup", type: "field", table: tables.find((t) => t.name.toLowerCase().includes("état") || t.name.toLowerCase().includes("etat")) || tables[0], shouldFieldBeAllowed: anyField },
    { key: "etatEvenementsLinkField", label: "Lien Événements (États de compte) — audit trail", type: "field", table: tables.find((t) => t.name.toLowerCase().includes("état") || t.name.toLowerCase().includes("etat")) || tables[0], shouldFieldBeAllowed: anyField },
    { key: "etatRevenusLinkField", label: "Lien Revenus (États de compte) — audit trail", type: "field", table: tables.find((t) => t.name.toLowerCase().includes("état") || t.name.toLowerCase().includes("etat")) || tables[0], shouldFieldBeAllowed: anyField },
    { key: "etatDepensesLinkField", label: "Lien Dépenses (États de compte) — audit trail", type: "field", table: tables.find((t) => t.name.toLowerCase().includes("état") || t.name.toLowerCase().includes("etat")) || tables[0], shouldFieldBeAllowed: anyField },

    // --- Rapports par événement (download only, never closes the period) ---
    { key: "revenusEvenementLinkField", label: "Lien Événements (Revenus) — rapports par événement", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "revenusCompteField", label: "Champ Compte (Revenus) — regroupement des rapports par événement", type: "field", table: revenusTable, shouldFieldBeAllowed: anyField },
    { key: "evenementLieuField", label: "Champ Lieu (Événements, optionnel) — rapports par événement", type: "field", table: evenementsTable, shouldFieldBeAllowed: anyField },
    { key: "organismesTable", label: "Table des Organismes (producteur du spectacle)", type: "table" },
    { key: "organismeTemplateField", label: "Champ template rapports par événement (Organismes, pièce jointe)", type: "field", table: organismesTable, shouldFieldBeAllowed: anyField },

    // --- Projets: Revenus / Dépenses follow the projet of the events shown (no date filter) ---
    // Empty = off: every line is placed by its date (historical behavior).
    { key: "evenementProjetsLinkField", label: "Lien Projets (Événements) — revenus/dépenses suivent le projet affiché", type: "field", table: evenementsTable, shouldFieldBeAllowed: anyField },
    { key: "factureProjetsLinkField", label: "Lien Projets (Factures)", type: "field", table: facturesTable, shouldFieldBeAllowed: anyField },
    { key: "depensesFactureLinkField", label: "Lien Facture (Dépenses)", type: "field", table: depensesTable, shouldFieldBeAllowed: anyField },
  ];
}

// --- UI: Spectacle card ---

function SpectacleCard({ name, subtitle, imageUrl, onClick }) {
  const initials = getInitials(name);
  return (
    <div
      onClick={onClick}
      className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm overflow-hidden cursor-pointer
                 hover:shadow-md transition-shadow duration-200
                 border border-gray-gray100 dark:border-gray-gray600"
    >
      <div className="w-full" style={{ height: 160, overflow: "hidden" }}>
        {imageUrl ? (
          <img src={imageUrl} alt={name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        ) : (
          <div className="flex items-center justify-center h-full" style={{ backgroundColor: "#666" }}>
            <span className="text-white text-4xl font-display font-bold">{initials}</span>
          </div>
        )}
      </div>
      <div className="p-3">
        <div className="font-semibold text-sm text-gray-gray700 dark:text-gray-gray100 truncate">{name}</div>
        {subtitle && (
          <div className="text-xs text-gray-gray500 dark:text-gray-gray300 truncate mt-0.5">{subtitle}</div>
        )}
      </div>
    </div>
  );
}

// --- UI: Period picker (Année + Mois) ---

function PeriodPicker({ year, month, onChangeYear, onChangeMonth }) {
  const now = new Date().getFullYear();
  const years = [];
  for (let y = now - 4; y <= now + 1; y++) years.push(y);

  const selectClass =
    "appearance-none bg-white dark:bg-gray-gray700 border border-gray-gray200 " +
    "dark:border-gray-gray600 rounded px-3 py-1.5 pr-8 text-sm " +
    "text-gray-gray700 dark:text-gray-gray100";

  return (
    <div className="flex items-center gap-4 flex-wrap">
      <label className="flex items-center gap-2 text-sm">
        <span className="text-gray-gray600 dark:text-gray-gray300">Année</span>
        <div className="relative">
          <select
            value={year}
            onChange={(e) => onChangeYear(parseInt(e.target.value, 10))}
            className={selectClass}
          >
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <svg className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-gray-gray500" viewBox="0 0 20 20" fill="currentColor">
            <path d="M5.5 7.5l4.5 4.5 4.5-4.5z" />
          </svg>
        </div>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <span className="text-gray-gray600 dark:text-gray-gray300">Mois</span>
        <div className="relative">
          <select
            value={month}
            onChange={(e) => onChangeMonth(parseInt(e.target.value, 10))}
            className={selectClass}
          >
            {MONTHS_FR.map((name, idx) => (
              <option key={idx + 1} value={idx + 1}>{name}</option>
            ))}
          </select>
          <svg className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-gray-gray500" viewBox="0 0 20 20" fill="currentColor">
            <path d="M5.5 7.5l4.5 4.5 4.5-4.5z" />
          </svg>
        </div>
      </label>
    </div>
  );
}

// --- KPI tile ---

function KpiTile({ label, value, accent }) {
  const accentClasses = {
    green: "text-green-greenDark1",
    red: "text-red-redDark1",
    blue: "text-blue-blueDark1",
  };
  return (
    <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm p-4">
      <div className="text-sm text-gray-gray500 dark:text-gray-gray300 uppercase tracking-wide">{label}</div>
      <div className={`text-3xl font-display font-bold mt-1 ${accentClasses[accent] || "text-gray-gray700 dark:text-gray-gray100"}`}>
        {fmtCurrency(value)}
      </div>
    </div>
  );
}

// --- UI: Saisies editor (Revenu = Revenus row; Dépense = Facture + 1 Revenus item) ---

function SaisiesEditor({ title, rows, onChange, revenusCategories, taxesChoices, monthName, defaultDate }) {
  const addRow = () => onChange([
    ...rows,
    { type: "revenu", categorieId: "", description: "", montant: "", taxes: "", date: defaultDate },
  ]);
  const updateRow = (idx, patch) => onChange(rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const removeRow = (idx) => onChange(rows.filter((_, i) => i !== idx));

  const totals = rows.reduce(
    (acc, r) => {
      const v = parseFloat(String(r.montant || "").replace(",", "."));
      if (isNaN(v)) return acc;
      if (r.type === "depense") acc.depense += v;
      else acc.revenu += v;
      return acc;
    },
    { revenu: 0, depense: 0 },
  );

  return (
    <div>
      <h3 className="text-lg font-semibold text-gray-gray700 dark:text-gray-gray100 mb-2">
        {title} <span className="text-sm font-normal text-gray-gray500">({monthName})</span>
      </h3>
      <div className="overflow-x-auto">
        <table className="w-full text-base border-collapse table-fixed">
          <colgroup>
            <col style={{ width: 150 }} />
            <col style={{ width: 140 }} />
            <col style={{ width: 180 }} />
            <col />
            <col style={{ width: 110 }} />
            <col style={{ width: 130 }} />
            <col style={{ width: 40 }} />
          </colgroup>
          <thead>
            <tr className="bg-gray-gray50 dark:bg-gray-gray800">
              <th className="text-left p-2 border-b border-gray-gray200 dark:border-gray-gray600">Type</th>
              <th className="text-left p-2 border-b border-gray-gray200 dark:border-gray-gray600">Date</th>
              <th className="text-left p-2 border-b border-gray-gray200 dark:border-gray-gray600">Catégorie</th>
              <th className="text-left p-2 border-b border-gray-gray200 dark:border-gray-gray600">Description</th>
              <th className="text-right p-2 border-b border-gray-gray200 dark:border-gray-gray600">Taxes</th>
              <th className="text-right p-2 border-b border-gray-gray200 dark:border-gray-gray600">Montant</th>
              <th className="p-2 border-b border-gray-gray200 dark:border-gray-gray600"></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="p-3 text-center text-gray-gray500 italic">
                  Aucune ligne. Clique sur « + Ajouter » pour saisir.
                </td>
              </tr>
            )}
            {rows.map((r, idx) => {
              const options = revenusCategories;
              return (
                <tr key={idx} className="border-b border-gray-gray100 dark:border-gray-gray700">
                  <td className="p-1">
                    <div className="inline-flex border border-gray-gray200 dark:border-gray-gray600 rounded overflow-hidden text-xs">
                      <button
                        onClick={() => updateRow(idx, { type: "revenu", categorieId: "" })}
                        className={`px-2 py-1 w-16 text-center ${
                          r.type !== "depense"
                            ? "bg-green-greenDark1 text-white"
                            : "bg-white dark:bg-gray-gray700 text-gray-gray700 dark:text-gray-gray100"
                        }`}
                      >
                        Revenu
                      </button>
                      <button
                        onClick={() => updateRow(idx, { type: "depense", categorieId: "" })}
                        className={`px-2 py-1 w-16 text-center ${
                          r.type === "depense"
                            ? "bg-red-redDark1 text-white"
                            : "bg-white dark:bg-gray-gray700 text-gray-gray700 dark:text-gray-gray100"
                        }`}
                      >
                        Dépense
                      </button>
                    </div>
                  </td>
                  <td className="p-1">
                    <input
                      type="date"
                      value={r.date || ""}
                      onChange={(e) => updateRow(idx, { date: e.target.value })}
                      className="w-full bg-transparent text-gray-gray700 dark:text-gray-gray100 px-2 py-1 rounded border border-gray-gray200 dark:border-gray-gray600 focus:border-blue-blue focus:outline-none"
                    />
                  </td>
                  <td className="p-1">
                    <select
                      value={r.categorieId}
                      onChange={(e) => updateRow(idx, { categorieId: e.target.value })}
                      className="bg-white dark:bg-gray-gray700 border border-gray-gray200 dark:border-gray-gray600 rounded px-2 py-1 text-base w-full"
                    >
                      <option value="">— Choisir —</option>
                      {options.map((opt) => (
                        <option key={opt.id} value={opt.id}>{opt.name}</option>
                      ))}
                    </select>
                  </td>
                  <td className="p-1">
                    <input
                      type="text"
                      value={r.description}
                      onChange={(e) => updateRow(idx, { description: e.target.value })}
                      placeholder="Description"
                      className="w-full bg-transparent text-gray-gray700 dark:text-gray-gray100 px-2 py-1 rounded border border-gray-gray200 dark:border-gray-gray600 focus:border-blue-blue focus:outline-none"
                    />
                  </td>
                  <td className="p-1">
                    <select
                      value={r.taxes || ""}
                      onChange={(e) => updateRow(idx, { taxes: e.target.value })}
                      className="bg-white dark:bg-gray-gray700 border border-gray-gray200 dark:border-gray-gray600 rounded px-2 py-1 text-base w-full"
                    >
                      <option value="">—</option>
                      {(taxesChoices || []).map((opt) => (
                        <option key={opt.id} value={opt.id}>{opt.name}</option>
                      ))}
                    </select>
                  </td>
                  <td className="p-1">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={r.montant}
                      onChange={(e) => updateRow(idx, { montant: e.target.value })}
                      placeholder="0"
                      className="w-full text-right bg-transparent text-gray-gray700 dark:text-gray-gray100 px-2 py-1 rounded border border-gray-gray200 dark:border-gray-gray600 focus:border-blue-blue focus:outline-none"
                    />
                  </td>
                  <td className="p-1 text-center">
                    <button
                      onClick={() => removeRow(idx)}
                      className="text-red-red hover:text-red-redDark1 px-2 py-1"
                      title="Supprimer la ligne"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
            <tr className="bg-gray-gray50 dark:bg-gray-gray800 font-semibold">
              <td colSpan={4} className="p-2">Totaux</td>
              <td className="p-2 text-right">
                <span className="text-green-greenDark1">+{fmtCurrency(totals.revenu)}</span>
                {" / "}
                <span className="text-red-redDark1">-{fmtCurrency(totals.depense)}</span>
              </td>
              <td className="p-2"></td>
            </tr>
          </tbody>
        </table>
      </div>
      <button
        onClick={addRow}
        className="mt-2 text-base text-blue-blue hover:underline"
      >
        + Ajouter une ligne
      </button>
    </div>
  );
}

// --- UI: Événements liés au projet ---
//
// JSON format: [{"label": "Date", "fieldName": "Date événement"}, {"label": "Lieu", "fieldName": "Venue"}, ...]
// Champs absents (vides) sur un événement sont masqués pour cette ligne.

function EvenementsList({ evenements, evenementsTable, fieldsConfig, dateField, reportedIds, year, month }) {
  const showCheck = !!reportedIds;
  // Expanded month groups ("YYYY-MM"); all collapsed by default, as in artist_report.
  const [expanded, setExpanded] = useState(() => new Set());
  const toggleGroup = (key) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const sorted = useMemo(() => {
    if (!dateField) return evenements;
    const key = (rec) => {
      const p = parseIsoParts(readDateIso(rec, dateField));
      return p ? p.year * 10000 + p.month * 100 + p.day : 0;
    };
    return [...evenements].sort((a, b) => key(a) - key(b));
  }, [evenements, dateField]);

  if (!sorted || sorted.length === 0) {
    return (
      <div className="text-sm text-gray-gray500 italic">
        Aucun événement lié à ce projet (non rapporté).
      </div>
    );
  }

  if (!fieldsConfig || fieldsConfig.length === 0) {
    return (
      <div className="text-sm text-gray-gray500 italic">
        Configurer le JSON « Champs à afficher pour les Événements » pour voir les colonnes.
      </div>
    );
  }

  // Resolve field objects from names (once per render).
  const fieldObjs = fieldsConfig.map((cfg) => {
    if (!evenementsTable) return { ...cfg, field: null };
    const field = evenementsTable.fields.find((f) => f.name === cfg.fieldName);
    return { ...cfg, field };
  });

  // Show every configured column whose field resolves in the table, even if all values are empty.
  const visibleCols = fieldObjs.filter((c) => !!c.field);

  if (visibleCols.length === 0) {
    return (
      <div className="text-sm text-gray-gray500 italic">
        Aucun champ d&apos;événement non vide à afficher. Vérifie que les champs sont
        « Visibles » dans la section Données des paramètres de l&apos;extension.
      </div>
    );
  }

  // For each column, sum values that are actually numbers. Strings (including date strings like
  // "2026-05-15", which parseFloat would mis-read as 2026) are skipped. A column is "numeric" only
  // when at least one row yields a real Number — those columns get a total in the footer.
  // Percent columns get no total (adding percentages means nothing).
  const columnTotals = visibleCols.map((c) => {
    if (numberKind(c.field) === "percent") return null;
    let sum = 0;
    let hasAny = false;
    for (const rec of sorted) {
      const raw = rec.getCellValue(c.field);
      if (typeof raw === "number" && !isNaN(raw)) {
        sum += raw;
        hasAny = true;
      }
    }
    return hasAny ? sum : null;
  });
  const hasAnyTotal = columnTotals.some((t) => t !== null);

  // Group by month of the event date ("YYYY-MM"), in date order. Months before the selected
  // period are rattrapages (past events never put on an État de compte).
  const groups = [];
  for (const rec of sorted) {
    const p = dateField ? parseIsoParts(readDateIso(rec, dateField)) : null;
    const key = p ? `${p.year}-${String(p.month).padStart(2, "0")}` : "—";
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.rows.push(rec);
    else groups.push({ key, label: p ? `${MONTHS_FR[p.month - 1]} ${p.year}` : "Sans date", p, rows: [rec] });
  }
  const isRattrapage = (p) => !!p && !!year && (p.year < year || (p.year === year && p.month < month));
  const groupTotal = (rows, field) =>
    rows.reduce((s, r) => {
      const raw = r.getCellValue(field);
      return typeof raw === "number" && !isNaN(raw) ? s + raw : s;
    }, 0);
  const allCollapsed = groups.every((g) => !expanded.has(g.key));

  return (
    <div className="overflow-x-auto">
      <div className="flex justify-end mb-1">
        <button
          onClick={() => setExpanded(allCollapsed ? new Set(groups.map((g) => g.key)) : new Set())}
          className="text-sm text-blue-blue hover:underline"
        >
          {allCollapsed ? "Tout déplier" : "Tout replier"}
        </button>
      </div>
      <table className="w-full text-sm border-collapse">
        <thead className="bg-gray-gray50 dark:bg-gray-gray800">
          <tr>
            {showCheck && <th className="p-2 border-b border-gray-gray200 dark:border-gray-gray600" style={{ width: 28 }}></th>}
            {visibleCols.map((c) => (
              <th key={c.fieldName} className="text-left p-2 border-b border-gray-gray200 dark:border-gray-gray600 font-medium text-gray-gray700 dark:text-gray-gray100 whitespace-nowrap">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const isCollapsed = !expanded.has(g.key);
            return (
              <Fragment key={g.key}>
                <tr
                  onClick={() => toggleGroup(g.key)}
                  className="bg-gray-gray100 dark:bg-gray-gray800 border-t border-gray-gray200 dark:border-gray-gray600 cursor-pointer select-none hover:bg-gray-gray200 dark:hover:bg-gray-gray600"
                >
                  {showCheck && <td className="p-2" style={{ width: 28 }}></td>}
                  {visibleCols.map((c, idx) => (
                    <td key={c.fieldName} className="p-2 font-semibold text-gray-gray700 dark:text-gray-gray100 whitespace-nowrap">
                      {idx === 0 ? (
                        <>
                          <span
                            className="inline-block w-4 text-gray-gray500 transition-transform"
                            style={{ transform: isCollapsed ? "rotate(-90deg)" : "none" }}
                          >
                            ▾
                          </span>
                          {g.label} <span className="text-gray-gray500 font-normal">({g.rows.length})</span>
                          {isRattrapage(g.p) && (
                            <span className="ml-1 px-1 rounded text-xs font-normal bg-orange-orangeLight2 text-orange-orangeDark1" title="Période antérieure jamais rapportée">
                              rattrapage
                            </span>
                          )}
                        </>
                      ) : columnTotals[idx] !== null ? fmtByKind(groupTotal(g.rows, c.field), numberKind(c.field)) : ""}
                    </td>
                  ))}
                </tr>
                {!isCollapsed && g.rows.map((rec) => (
                  <tr key={rec.id} className="border-b border-gray-gray100 dark:border-gray-gray700 hover:bg-gray-gray50 dark:hover:bg-gray-gray800">
                    {showCheck && (
                      <td className="p-2 text-center" style={{ width: 28 }}>
                        {reportedIds.has(rec.id)
                          ? <span className="text-green-greenDark1" title="Inclus dans l'État de compte">✓</span>
                          : ""}
                      </td>
                    )}
                    {visibleCols.map((c) => {
                      const v = rec.getCellValueAsString(c.field);
                      return (
                        <td key={c.fieldName} className="p-2 text-gray-gray700 dark:text-gray-gray100 align-top">
                          {v || ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            );
          })}
          {hasAnyTotal && (
            <tr className="bg-gray-gray50 dark:bg-gray-gray800 font-semibold border-t border-gray-gray200 dark:border-gray-gray600">
              {showCheck && <td className="p-2" style={{ width: 28 }}></td>}
              {visibleCols.map((c, idx) => (
                <td key={c.fieldName} className="p-2 text-gray-gray700 dark:text-gray-gray100 whitespace-nowrap">
                  {columnTotals[idx] !== null ? fmtByKind(columnTotals[idx], numberKind(c.field)) : (idx === 0 ? `Total (${sorted.length})` : "")}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// --- UI: Revenus groupés par catégorie ---

// `revenusFactureDates` is a Map(revenuId → ISO date) computed by the parent from the linked Facture.
// `extraEntries` = computed lines that aren't records ({ id, cat, dateIso, desc, m }),
// e.g. the cachet of an event that has no invoice line yet.
function RevenusByCategory({ revenus, montantField, categorieField, descriptionField, fournisseurField, revenusFactureDates, reportedIds, groupByCategory = true, totalLabel = "Total", year, month, extraEntries }) {
  // Expanded groups (compte names); all collapsed by default, as in artist_report.
  const [expanded, setExpanded] = useState(() => new Set());
  const toggleGroup = (key) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  // Entries dated before the selected month are rattrapages (never put on an État de compte).
  const periodStart = year && month ? monthIsoDate(year, month) : null;
  // When reportedIds is provided, show a leading ✓ column marking items already in the saved report.
  const showCheck = !!reportedIds;
  const checkCell = (id) => (
    <td className="p-2 text-center" style={{ width: 28 }}>
      {reportedIds && reportedIds.has(id)
        ? <span className="text-green-greenDark1" title="Inclus dans l'État de compte">✓</span>
        : ""}
    </td>
  );
  // Records and extra entries normalised to rows; zero amounts are hidden (nothing to show).
  const entries = useMemo(() => {
    const fromRecords = (revenus || []).map((r) => ({
      id: r.id,
      dateIso: revenusFactureDates.get(r.id) || "",
      desc: descriptionField ? r.getCellValueAsString(descriptionField) : "",
      fournisseur: fournisseurField ? r.getCellValueAsString(fournisseurField) : "",
      cat: categorieField ? r.getCellValueAsString(categorieField) : "",
      m: Number(r.getCellValue(montantField)) || 0,
    }));
    return [...fromRecords, ...(extraEntries || [])].filter((e) => e.m !== 0);
  }, [revenus, extraEntries, revenusFactureDates, descriptionField, fournisseurField, categorieField, montantField]);
  const groups = useMemo(() => {
    if (!groupByCategory) return null;
    const map = new Map();
    for (const e of entries) {
      const key = e.cat || "—";
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(e);
    }
    return Array.from(map.entries())
      .map(([cat, rows]) => [cat, [...rows].sort((a, b) => (a.dateIso || "").localeCompare(b.dateIso || ""))])
      .sort(([a], [b]) => a.localeCompare(b, "fr", { numeric: true }));
  }, [entries, groupByCategory]);

  if (entries.length === 0) {
    return (
      <div className="text-sm text-gray-gray500 italic">
        Aucune entrée pour cette période.
      </div>
    );
  }

  const grandTotal = entries.reduce((s, e) => s + e.m, 0);

  const allCollapsed = !groups || groups.every(([k]) => !expanded.has(k));

  return (
    <div>
    {groupByCategory && (
      <div className="flex justify-end mb-1">
        <button
          onClick={() => setExpanded(allCollapsed ? new Set(groups.map(([k]) => k)) : new Set())}
          className="text-sm text-blue-blue hover:underline"
        >
          {allCollapsed ? "Tout déplier" : "Tout replier"}
        </button>
      </div>
    )}
    <div className="border border-gray-gray100 dark:border-gray-gray600 rounded overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-gray-gray50 dark:bg-gray-gray800">
          <tr>
            {showCheck && <th className="p-2" style={{ width: 28 }}></th>}
            <th className="text-left p-2">Date</th>
            {!groupByCategory && categorieField && <th className="text-left p-2">Catégorie</th>}
            {fournisseurField && <th className="text-left p-2">Fournisseur</th>}
            <th className="text-left p-2">Description</th>
            <th className="text-right p-2" style={{ width: 130 }}>Montant</th>
          </tr>
        </thead>
        <tbody>
          {groupByCategory ? (
            groups.map(([cat, rows]) => {
              const isCollapsed = !expanded.has(cat);
              return (
                <Fragment key={cat}>
                  <tr
                    onClick={() => toggleGroup(cat)}
                    className="bg-gray-gray100 dark:bg-gray-gray800 border-t border-gray-gray200 dark:border-gray-gray600 cursor-pointer select-none hover:bg-gray-gray200 dark:hover:bg-gray-gray600"
                  >
                    {/* No per-category subtotal (client request): only the grand total below. */}
                    <td colSpan={(showCheck ? 4 : 3) + (fournisseurField ? 1 : 0)} className="p-2 font-semibold text-gray-gray700 dark:text-gray-gray100">
                      <span
                        className="inline-block w-4 text-gray-gray500 transition-transform"
                        style={{ transform: isCollapsed ? "rotate(-90deg)" : "none" }}
                      >
                        ▾
                      </span>
                      {cat} <span className="text-gray-gray500 font-normal">({rows.length})</span>
                    </td>
                  </tr>
                  {!isCollapsed && rows.map((row) => {
                    return (
                      <tr key={row.id} className="border-t border-gray-gray100 dark:border-gray-gray700">
                        {showCheck && checkCell(row.id)}
                        <td className="p-2 text-gray-gray600 dark:text-gray-gray300 whitespace-nowrap">
                          {typeof row.dateIso === "string" ? row.dateIso.slice(0, 10) : ""}
                          {periodStart && row.dateIso && row.dateIso < periodStart && (
                            <span className="ml-1 px-1 rounded text-xs bg-orange-orangeLight2 text-orange-orangeDark1" title="Période antérieure jamais rapportée">
                              rattrapage
                            </span>
                          )}
                        </td>
                        {fournisseurField && <td className="p-2 text-gray-gray600 dark:text-gray-gray300">{row.fournisseur}</td>}
                        <td className="p-2 text-gray-gray600 dark:text-gray-gray300">{row.desc}</td>
                        <td className="p-2 text-right text-gray-gray700 dark:text-gray-gray100 whitespace-nowrap">
                          {fmtCurrency(row.m)}
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })
          ) : (
            [...entries]
              .sort((a, b) => (a.dateIso || "").localeCompare(b.dateIso || ""))
              .map((row) => (
                <tr key={row.id} className="border-t border-gray-gray100 dark:border-gray-gray700">
                  {showCheck && checkCell(row.id)}
                  <td className="p-2 text-gray-gray600 dark:text-gray-gray300 whitespace-nowrap">
                    {typeof row.dateIso === "string" ? row.dateIso.slice(0, 10) : ""}
                  </td>
                  {categorieField && (
                    <td className="p-2 text-gray-gray600 dark:text-gray-gray300">{row.cat}</td>
                  )}
                  {fournisseurField && <td className="p-2 text-gray-gray600 dark:text-gray-gray300">{row.fournisseur}</td>}
                  <td className="p-2 text-gray-gray600 dark:text-gray-gray300">{row.desc}</td>
                  <td className="p-2 text-right text-gray-gray700 dark:text-gray-gray100 whitespace-nowrap">
                    {fmtCurrency(row.m)}
                  </td>
                </tr>
              ))
          )}
          <tr className="bg-gray-gray50 dark:bg-gray-gray800 font-semibold border-t border-gray-gray200 dark:border-gray-gray600">
            <td colSpan={(!groupByCategory && categorieField ? 3 : 2) + (showCheck ? 1 : 0) + (fournisseurField ? 1 : 0)} className="p-2">{totalLabel}</td>
            <td className="p-2 text-right whitespace-nowrap">{fmtCurrency(grandTotal)}</td>
          </tr>
        </tbody>
      </table>
    </div>
    </div>
  );
}

// --- UI: État de compte snapshot (record metadata only — attachment is added manually in Airtable) ---

function EtatDeCompteUpload({
  etatsTable,
  etatsRecords,
  spectacleId,
  year,
  month,
  etatSpectacleLinkField,
  etatDateField,
  etatAttachmentField,
  etatTotalRevenusField,
  etatTotalDepensesField,
  etatEvenementsLinkField,
  etatRevenusLinkField,
  evenementIds,
  revenusIds,
  etatDepensesLinkField,
  depensesIds,
  kpis,
  onBeforeSnapshot,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Find the existing État de compte for this spectacle + this month.
  const existing = useMemo(() => {
    if (!etatsRecords || !spectacleId || !etatSpectacleLinkField || !etatDateField) return null;
    return etatsRecords.find((rec) => {
      const links = resolveLinkedIds(rec, etatSpectacleLinkField);
      if (!links.includes(spectacleId)) return false;
      const d = rec.getCellValue(etatDateField);
      const p = parseIsoParts(d);
      return p && p.year === year && p.month === month;
    }) || null;
  }, [etatsRecords, spectacleId, etatSpectacleLinkField, etatDateField, year, month]);

  const existingAttachment = existing && etatAttachmentField
    ? (() => {
        const v = existing.getCellValue(etatAttachmentField);
        return Array.isArray(v) && v.length > 0 ? v[0] : null;
      })()
    : null;

  const snapshot = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      // Run the Excel download + saisies save first; errors there must not block the snapshot.
      if (onBeforeSnapshot) {
        try {
          await onBeforeSnapshot();
        } catch (e) {
          console.error("Pre-snapshot actions failed:", e);
        }
      }
      const isoDate = monthIsoDate(year, month);
      const baseFields = {};
      if (etatDateField) baseFields[etatDateField.id] = isoDate;
      if (etatSpectacleLinkField) baseFields[etatSpectacleLinkField.id] = [{ id: spectacleId }];
      if (etatEvenementsLinkField && Array.isArray(evenementIds)) {
        baseFields[etatEvenementsLinkField.id] = evenementIds.map((id) => ({ id }));
      }
      if (etatRevenusLinkField && Array.isArray(revenusIds)) {
        baseFields[etatRevenusLinkField.id] = revenusIds.map((id) => ({ id }));
      }
      if (etatDepensesLinkField && Array.isArray(depensesIds)) {
        baseFields[etatDepensesLinkField.id] = depensesIds.map((id) => ({ id }));
      }
      // Optional frozen totals (bases without rollups on the État de compte). A computed field
      // (rollup/formula) already holds the total and can't be written: skip it.
      if (etatTotalRevenusField && !etatTotalRevenusField.isComputed) baseFields[etatTotalRevenusField.id] = kpis.revenus;
      if (etatTotalDepensesField && !etatTotalDepensesField.isComputed) baseFields[etatTotalDepensesField.id] = kpis.depenses;
      if (existing) {
        await etatsTable.updateRecordsAsync([{ id: existing.id, fields: baseFields }]);
      } else {
        await etatsTable.createRecordsAsync([{ fields: baseFields }]);
      }
      // The record is opened by clicking the card itself (see the wrapper onClick), not from here.
    } catch (err) {
      console.error("État de compte snapshot failed:", err);
      setError(`Erreur : ${err.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onClick={existing ? () => expandRecord(existing) : undefined}
      title={existing ? "Ouvrir le record" : undefined}
      className={`rounded-lg border border-gray-gray200 dark:border-gray-gray600 bg-white dark:bg-gray-gray700 p-4 ${
        existing ? "cursor-pointer hover:bg-gray-gray50 dark:hover:bg-gray-gray800" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="text-sm">
          <div className="font-semibold text-gray-gray700 dark:text-gray-gray200">
            État de compte · {MONTHS_FR[month - 1]} {year}
          </div>
          {existingAttachment ? (
            <div className="mt-2 flex items-start gap-3">
              {existingAttachment.thumbnails?.large?.url ? (
                <img
                  src={existingAttachment.thumbnails.large.url}
                  alt={existingAttachment.filename}
                  style={{ maxHeight: 120, maxWidth: 120, objectFit: "contain" }}
                  className="rounded border border-gray-gray200 dark:border-gray-gray600"
                />
              ) : (
                <div
                  className="flex items-center justify-center rounded border border-gray-gray200 dark:border-gray-gray600 bg-gray-gray50 dark:bg-gray-gray800 text-gray-gray500"
                  style={{ width: 80, height: 80, fontSize: 28 }}
                >
                  📎
                </div>
              )}
              <div className="text-xs text-gray-gray500 dark:text-gray-gray300">
                <div className="font-medium text-gray-gray700 dark:text-gray-gray200 break-all">
                  {existingAttachment.filename}
                </div>
                <a
                  href={existingAttachment.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-blue-blue hover:underline"
                >
                  Télécharger
                </a>
              </div>
            </div>
          ) : existing ? (
            <div className="text-xs text-gray-gray500 mt-1">
              Rapport enregistré · attache le .xlsx dans la cellule Airtable
            </div>
          ) : (
            <div className="text-xs text-gray-gray500 mt-1">
              Aucun rapport pour cette période
            </div>
          )}
        </div>
        <button
          onClick={(e) => {
            e.stopPropagation();
            snapshot();
          }}
          disabled={busy}
          className={`px-4 py-2 rounded text-sm font-medium ${
            busy
              ? "bg-gray-gray200 text-gray-gray500 cursor-wait"
              : "bg-blue-blue text-white hover:bg-blue-blueDark1"
          }`}
        >
          {busy ? "Traitement…" : existing ? "Recalculer le rapport" : "Créer le rapport"}
        </button>
      </div>
      {error && (
        <div className="mt-2 rounded bg-red-redLight3 dark:bg-red-redDusty/20 border border-red-redLight2 p-2 text-sm text-red-redDark1 dark:text-red-redLight1">
          {error}
        </div>
      )}
    </div>
  );
}

// --- Excel export (template-based, dynamic sections) ---
//
// Tags: {{nom_spectacle}}, {{periode}}, {{annee}}, {{mois}}, {{date_generation}},
//       {{total_revenus}}, {{total_depenses}}, {{solde}}
// Section markers (each on its own row): {{events_marker}}, {{revenus_marker}}, {{factures_marker}}
//   At a marker, the row becomes the section header, and N data rows are inserted below it.

const NUM_FMT_MONEY = '#,##0.00" $"';
const NUM_FMT_NUMBER = "#,##0";
const NUM_FMT_PERCENT = "0%";
const ROBOTO = "Roboto";
const FONT_SIZE = 10;

// Find the row index where a marker appears (1-based, ExcelJS convention).
function findMarkerRow(ws, key) {
  let found = null;
  ws.eachRow({ includeEmpty: false }, (row, rowIdx) => {
    if (found) return;
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (found) return;
      const v = cell.value;
      const text = typeof v === "string" ? v : v && typeof v === "object" && typeof v.text === "string" ? v.text : "";
      if (text.includes(`{{${key}}}`)) found = rowIdx;
    });
  });
  return found;
}

// Insert a section (header + N rows) at a marker. Returns the number of rows added below the marker
// so callers can compensate when processing multiple markers top-down (we process bottom-up to avoid this).
// `colFormats` (optional): numFmt per column; numbers default to money.
function writeSection(ws, markerRow, headers, rows, totalsRow, colFormats) {
  // Clear the marker row (it will become the header row).
  const headerRow = ws.getRow(markerRow);
  headerRow.eachCell({ includeEmpty: true }, (cell) => { cell.value = null; cell.font = null; });

  if (headers.length === 0) {
    headerRow.getCell(1).value = "Rien à afficher";
    headerRow.getCell(1).font = { name: ROBOTO, size: FONT_SIZE, italic: true, color: { argb: "FF888888" } };
    return 0;
  }

  const BAND_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFEFEF" } };
  const BORDER_BOTTOM = { bottom: { style: "thin" } };
  const BORDER_TOP = { top: { style: "thin" } };

  // Write header text + apply band fill and bottom border across ALL columns of the section,
  // so the visual line spans the full width even where cells are spacer-empty.
  for (let c = 1; c <= headers.length; c++) {
    const cell = headerRow.getCell(c);
    const h = headers[c - 1];
    if (h !== "" && h != null) {
      cell.value = h;
      cell.font = { name: ROBOTO, size: FONT_SIZE, bold: true };
    }
    cell.fill = BAND_FILL;
    cell.border = BORDER_BOTTOM;
  }

  // Insert data rows (+ optional totals row) below the marker row.
  const allRows = totalsRow ? [...rows, totalsRow] : rows;
  if (allRows.length > 0) ws.spliceRows(markerRow + 1, 0, ...allRows);

  // Apply Roboto font + currency format on cells that received a value.
  for (let i = 0; i < allRows.length; i++) {
    for (let c = 1; c <= headers.length; c++) {
      const cell = ws.getCell(markerRow + 1 + i, c);
      if (cell.value == null || cell.value === "") continue;
      cell.font = { ...(cell.font || {}), name: ROBOTO, size: FONT_SIZE };
      if (typeof cell.value === "number") cell.numFmt = colFormats?.[c - 1] || NUM_FMT_MONEY;
    }
  }

  // Style totals row: bold + band fill + top border across ALL columns.
  if (totalsRow) {
    const totalsRowIdx = markerRow + 1 + rows.length;
    for (let c = 1; c <= headers.length; c++) {
      const cell = ws.getCell(totalsRowIdx, c);
      if (cell.value != null && cell.value !== "") {
        cell.font = { name: ROBOTO, size: FONT_SIZE, bold: true };
        if (typeof cell.value === "number") cell.numFmt = colFormats?.[c - 1] || NUM_FMT_MONEY;
      }
      cell.fill = BAND_FILL;
      cell.border = BORDER_TOP;
    }
  }

  return allRows.length;
}

function buildEventsSection(records, fieldsConfig, evenementsTable, dateField) {
  if (!records.length || !fieldsConfig.length || !evenementsTable) return { headers: [], rows: [], totals: null };
  const cols = fieldsConfig
    .map((cfg) => ({ ...cfg, field: evenementsTable.fields.find((f) => f.name === cfg.fieldName) }))
    .filter((c) => c.field);

  const sorted = dateField
    ? [...records].sort((a, b) => (readDateIso(a, dateField) || "").localeCompare(readDateIso(b, dateField) || ""))
    : records;

  // Keep every configured column, even if empty across all records: the template reserves a
  // fixed column for each, so dropping empty ones would shift everything to its right.
  const visible = cols;

  if (visible.length === 0) return { headers: [], rows: [], totals: null };
  const headers = visible.map((c) => c.label);

  // For each visible column, decide whether it is numeric (raw cell value is a number on at least one record).
  // We use raw values for the data rows of numeric columns so the totals row aligns, and strings elsewhere.
  const numericCols = visible.map((c) =>
    sorted.some((r) => typeof r.getCellValue(c.field) === "number"),
  );

  const rows = sorted.map((r) =>
    visible.map((c, i) => {
      if (numericCols[i]) {
        const v = r.getCellValue(c.field);
        return typeof v === "number" ? v : null;
      }
      return r.getCellValueAsString(c.field);
    }),
  );

  // Number format per column from the field type: only currency columns get "$".
  const kinds = visible.map((c) => numberKind(c.field));
  const formats = kinds.map((k) => (k === "currency" ? NUM_FMT_MONEY : k === "percent" ? NUM_FMT_PERCENT : NUM_FMT_NUMBER));

  // Totals row: "Total" label in the first column, sums in numeric columns (not percentages), empty elsewhere.
  const totalsRow = visible.map((c, i) => {
    if (i === 0) return "Total";
    if (!numericCols[i] || kinds[i] === "percent") return "";
    return sorted.reduce((s, r) => {
      const v = r.getCellValue(c.field);
      return s + (typeof v === "number" ? v : 0);
    }, 0);
  });

  return { headers, rows, totals: totalsRow, formats };
}

// Wide row layouts (10 cols, empty strings act as spacers).
// Revenus: col 1 = Catégorie, col 3 = Date, col 6 = Description, col 9 = Montant
// Dépenses: col 1 = Catégorie, col 3 = Date, col 6 = Description, col 10 = Montant
function makeRevenusRow(cat, date, desc, montant) {
  const row = ["", "", "", "", "", "", "", "", "", ""];
  row[0] = cat;
  row[2] = date;
  row[5] = desc;
  row[8] = montant;
  return row;
}
function makeDepensesRow(cat, date, desc, montant) {
  const row = ["", "", "", "", "", "", "", "", "", ""];
  row[0] = cat;
  row[2] = date;
  row[5] = desc;
  row[9] = montant;
  return row;
}
const REVENUS_HEADERS = makeRevenusRow("Catégorie", "Date", "Description", "Montant");
const DEPENSES_HEADERS = makeDepensesRow("Catégorie", "Date", "Description", "Montant");

// `extraEntries` = in-memory saisies not yet persisted to Airtable, shaped as
// { cat, date, desc, amt } so the just-downloaded Excel reflects them immediately.
function buildRevenusSection(records, montantField, categorieField, descField, dates, extraEntries = []) {
  const items = records.map((r) => ({
    cat: categorieField ? r.getCellValueAsString(categorieField) || "—" : "—",
    date: dates.get(r.id) || "",
    desc: descField ? r.getCellValueAsString(descField) : "",
    amt: Number(r.getCellValue(montantField)) || 0,
  }));
  for (const e of extraEntries) {
    items.push({ cat: e.cat || "—", date: e.date || "", desc: e.desc || "", amt: e.amt });
  }
  if (!items.length) return { headers: [], rows: [] };
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.cat)) groups.set(it.cat, []);
    groups.get(it.cat).push(it);
  }
  const sorted = Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b, "fr"));
  const rows = [];
  let grandTotal = 0;
  for (const [cat, its] of sorted) {
    for (const it of its) {
      grandTotal += it.amt;
      rows.push(makeRevenusRow(cat, it.date, it.desc, it.amt));
    }
  }
  const totals = makeRevenusRow("Total revenus", "", "", grandTotal);
  return { headers: REVENUS_HEADERS, rows, totals };
}

// "Dépenses" = Revenus items with a negative montant. Flat list (matches the UI which renders them
// with groupByCategory={false}), sorted by date, with absolute amounts. Uses the same wide layout
// as buildRevenusSection (col 1=Cat, col 3=Date, col 6=Desc, col 10=Montant).
function buildDepensesSection(records, montantField, categorieField, descField, dates, extraEntries = []) {
  const items = records.map((r) => ({
    cat: categorieField ? r.getCellValueAsString(categorieField) : "",
    date: dates.get(r.id) || "",
    desc: descField ? r.getCellValueAsString(descField) : "",
    amt: Math.abs(Number(r.getCellValue(montantField)) || 0),
  }));
  for (const e of extraEntries) {
    items.push({ cat: e.cat || "", date: e.date || "", desc: e.desc || "", amt: e.amt });
  }
  if (!items.length) return { headers: [], rows: [] };
  items.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  let total = 0;
  const rows = items.map((it) => {
    total += it.amt;
    return makeDepensesRow(it.cat, it.date, it.desc, it.amt);
  });
  const totalsRow = makeDepensesRow("Total dépenses", "", "", total);
  return { headers: DEPENSES_HEADERS, rows, totals: totalsRow };
}

async function exportFromTemplate({
  templateUrl, spectacleName, year, month, totals,
  evenements, evenementFieldsConfig, evenementsTable, evenementDateField,
  revenus, revenusMontantField, revenusCategorieField, revenusDescriptionField, revenusFactureDates,
  depenses, depensesFields, saisies, depenseEntries = [],
}) {
  const { default: ExcelJS } = await import("exceljs");
  const periodLabel = `${MONTHS_FR[month - 1]} ${year}`;
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  const res = await fetch(templateUrl);
  if (!res.ok) throw new Error(`Téléchargement template échoué: ${res.status}`);
  const buf = await res.arrayBuffer();

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet("Rapport") || wb.worksheets[0];
  if (!ws) throw new Error("Aucune feuille dans le template");

  // 1. Replace simple tags everywhere.
  const replacements = {
    nom_spectacle: spectacleName,
    periode: periodLabel,
    annee: String(year),
    mois: MONTHS_FR[month - 1],
    date_generation: todayIso,
    total_revenus: fmtCurrency(totals.revenus),
    total_depenses: fmtCurrency(totals.depenses),
    solde: fmtCurrency(totals.solde),
  };
  const replaceTags = (s) => {
    let out = s;
    for (const [k, v] of Object.entries(replacements)) {
      out = out.replace(new RegExp(`\\{\\{${k}\\}\\}`, "g"), v);
    }
    return out;
  };
  ws.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (typeof cell.value === "string") cell.value = replaceTags(cell.value);
      else if (cell.value && typeof cell.value === "object" && typeof cell.value.text === "string") {
        cell.value = { ...cell.value, text: replaceTags(cell.value.text) };
      }
    });
  });

  // 2. Build the 3 sections. Unsaved saisies (typically 0, occasionally 1-2 rows) are injected
  //    in-memory so this download already reflects them, before they are persisted to Airtable.
  let revenuSaisies = [];
  let depenseSaisies = depenseEntries.map((e) => ({ cat: e.cat, date: e.dateIso, desc: e.desc, amt: e.m }));
  if (saisies && saisies.length) {
    for (const r of saisies) {
      const raw = parseFloat(String(r.montant || "").replace(",", "."));
      if (!r.categorieId || isNaN(raw) || raw === 0) continue;
      const catName =
        revenusCategorieField?.options?.choices?.find((c) => c.id === r.categorieId)?.name || "—";
      const entry = { cat: catName, date: r.date || "", desc: r.description || "", amt: Math.abs(raw) };
      if (r.type === "depense") depenseSaisies.push(entry);
      else revenuSaisies.push(entry);
    }
  }
  const eventsSection = buildEventsSection(evenements, evenementFieldsConfig, evenementsTable, evenementDateField);
  const revenusSection = buildRevenusSection(revenus, revenusMontantField, revenusCategorieField, revenusDescriptionField, revenusFactureDates, revenuSaisies);
  const depensesSection = buildDepensesSection(depenses, depensesFields.montantField, depensesFields.categorieField, depensesFields.descriptionField, revenusFactureDates, depenseSaisies);

  // 3. Find marker rows AFTER tag replacement.
  // Process them bottom-up so earlier insertions don't shift later marker rows.
  const markers = [
    { key: "events_marker", section: eventsSection },
    { key: "revenus_marker", section: revenusSection },
    { key: "factures_marker", section: depensesSection },
  ].map((m) => ({ ...m, row: findMarkerRow(ws, m.key) }))
   .filter((m) => m.row != null)
   .sort((a, b) => b.row - a.row);

  for (const m of markers) {
    writeSection(ws, m.row, m.section.headers, m.section.rows, m.section.totals, m.section.formats);
  }

  wb.calcProperties = { ...(wb.calcProperties || {}), fullCalcOnLoad: true };

  const out = await wb.xlsx.writeBuffer();
  const blob = new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const safe = (s) => String(s).replace(/[^a-zA-Z0-9_-]+/g, "_");
  a.href = url;
  a.download = `Rapport_${safe(spectacleName)}_${year}-${String(month).padStart(2, "0")}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Config prompt ---

function ConfigPrompt() {
  return (
    <div className="flex items-center justify-center min-h-screen p-8 bg-gray-gray50 dark:bg-gray-gray800">
      <div className="max-w-md text-center">
        <p className="text-gray-gray600 dark:text-gray-gray200">
          Veuillez configurer les tables et champs dans les propriétés de l&apos;extension
          (Spectacles, Événements, Revenus, Factures).
        </p>
      </div>
    </div>
  );
}

// --- Helpers: extract single-select options ---

function getSelectOptions(field, ignoreList) {
  if (!field) return [];
  const opts = field.options?.choices || [];
  const ignoreSet = new Set((ignoreList || []).map((s) => String(s).toLowerCase()));
  return opts
    .filter((o) => !ignoreSet.has(String(o.name).toLowerCase()))
    .map((o) => ({ id: o.id, name: o.name }));
}

// --- Main App ---

function ProjectReportApp() {
  const { customPropertyValueByKey } = useCustomProperties(getCustomProperties);
  const { spectaclesTable, evenementsTable, revenusTable, facturesTable } = customPropertyValueByKey;

  if (!spectaclesTable || !evenementsTable || !revenusTable || !facturesTable) {
    return <ConfigPrompt />;
  }
  return <ReportInner cfg={customPropertyValueByKey} />;
}

// Accent- and case-insensitive key for comparing Type values ("Dépôt" = "depot").
const normType = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

function ReportInner({ cfg }) {
  const base = useBase();
  const {
    spectaclesTable, spectacleImageField, spectacleSubtitleField,
    evenementsTable, evenementSpectacleIdField, evenementDateField, evenementCachetField, evenementRemiseField, evenementCommissionField, evenementLabelsCsv, evenementFieldsCsv, afficherSaisies,
    revenusTable, revenusFactureLinkField, revenusDateField, revenusMontantField, revenusCategorieField, revenusDescriptionField, revenusTaxesField, revenusSpectacleLinkField, revenusSpectacleIdField,
    templatesPat,
    facturesTable, factureSpectacleLinkField, factureDateWriteField,
    factureDescriptionField,
    etatsTable, etatSpectacleLinkField, etatDateField, etatAttachmentField,
    etatEvenementsLinkField, etatRevenusLinkField, etatDepensesLinkField,
    etatTotalRevenusField, etatTotalDepensesField,
    revenusDateFallbackField, revenusTypesExclus,
    depensesTable, depensesSpectacleField, depensesDateField, depensesDateFallbackField,
    depensesMontantField, depensesCompteField, depensesDescriptionField, depensesFournisseurField, depensesEvenementLinkField,
    revenusEvenementLinkField, revenusCompteField, evenementLieuField,
    organismesTable, organismeTemplateField,
    evenementProjetsLinkField, factureProjetsLinkField, depensesFactureLinkField,
  } = cfg;

  // Organisme link: Spectacles.Producteur → Factures.Organisations (each falls back to "Organismes").
  const spectacleProducteurField = useMemo(
    () => findFieldByName(spectaclesTable, "Producteur", "Organismes"),
    [spectaclesTable],
  );
  const factureOrganisationField = useMemo(
    () => findFieldByName(facturesTable, "Organisations", "Organismes"),
    [facturesTable],
  );

  const spectaclesRecords = useRecords(spectaclesTable);
  const evenementsRecords = useRecords(evenementsTable);
  const revenusRecordsRaw = useRecords(revenusTable);
  // Revenus lines whose Catégorie (the Type field) is excluded (Dépôt, Balance, Garantie, Overage: payments of the cachet
  // already counted on the event line) are dropped everywhere in the monthly report: KPIs, Revenus
  // and Dépenses sections, Excel, État totals and links, and "invoiced event" detection.
  const revenusRecords = useMemo(() => {
    const excluded = new Set(String(revenusTypesExclus || "").split(",").map(normType).filter(Boolean));
    if (!revenusCategorieField || excluded.size === 0) return revenusRecordsRaw;
    return (revenusRecordsRaw || []).filter((r) => !excluded.has(normType(r.getCellValueAsString(revenusCategorieField))));
  }, [revenusRecordsRaw, revenusCategorieField, revenusTypesExclus]);
  const depensesRecords = useRecords(depensesTable || revenusTable);
  const etatsRecords = useRecords(etatsTable || revenusTable);
  const organismesRecords = useRecords(organismesTable || spectaclesTable);
  const facturesRecords = useRecords(facturesTable);

  const [selectedSpectacleId, setSelectedSpectacleId] = useState(null);
  // "mensuel" = monthly État de compte (can close the period); "evenements" = per-event download.
  const [mode, setMode] = useState("mensuel");
  const [spectacleSearch, setSpectacleSearch] = useState("");
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);
  const [saisies, setSaisies] = useState([]);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(null);

  useEffect(() => {
    setSaisies([]);
    setSavedMsg(null);
  }, [selectedSpectacleId, year, month]);

  // Shown unless the setting is unticked. Hiding drops the unsaved rows, so no invisible amount
  // stays in the totals.
  const showSaisies = afficherSaisies !== false;
  useEffect(() => {
    if (!showSaisies) setSaisies([]);
  }, [showSaisies]);

  // Zip two CSV custom properties (labels + field names) into [{label, fieldName}, ...].
  // Length-limit workaround for Airtable's string custom property: splitting across two
  // shorter inputs avoids the cap a single JSON value hits.
  const evenementFieldsConfig = useMemo(() => {
    const labels = (evenementLabelsCsv || "").split(",").map((s) => s.trim()).filter(Boolean);
    const fields = (evenementFieldsCsv || "").split(",").map((s) => s.trim()).filter(Boolean);
    const n = Math.min(labels.length, fields.length);
    const out = [];
    for (let i = 0; i < n; i++) out.push({ label: labels[i], fieldName: fields[i] });
    return out;
  }, [evenementLabelsCsv, evenementFieldsCsv]);

  // Build Spectacle cards
  const spectacles = useMemo(() => {
    if (!spectaclesRecords) return [];
    return spectaclesRecords.map((rec) => {
      let imageUrl = null;
      if (spectacleImageField) {
        const att = rec.getCellValue(spectacleImageField);
        if (Array.isArray(att) && att.length > 0) {
          imageUrl = att[0].thumbnails?.large?.url || att[0].url;
        }
      }
      const subtitle = spectacleSubtitleField ? rec.getCellValueAsString(spectacleSubtitleField) : "";
      return { id: rec.id, name: rec.name, subtitle, imageUrl };
    });
  }, [spectaclesRecords, spectacleImageField, spectacleSubtitleField]);

  const selectedSpectacle = useMemo(
    () => spectacles.find((s) => s.id === selectedSpectacleId) || null,
    [spectacles, selectedSpectacleId],
  );

  // The État de compte for the currently selected spectacle + month, if it already exists.
  // Items linked to *this* statement stay eligible so the snapshot can be updated; items
  // linked to *another* statement are locked (already reconciled) and must not be re-linked.
  const currentEtatId = useMemo(() => {
    if (!etatsRecords || !selectedSpectacleId || !etatSpectacleLinkField || !etatDateField) return null;
    const rec = etatsRecords.find((r) => {
      const links = resolveLinkedIds(r, etatSpectacleLinkField);
      if (!links.includes(selectedSpectacleId)) return false;
      const p = parseIsoParts(r.getCellValue(etatDateField));
      return p && p.year === year && p.month === month;
    });
    return rec ? rec.id : null;
  }, [etatsRecords, selectedSpectacleId, etatSpectacleLinkField, etatDateField, year, month]);

  // IDs of Événements / Revenus already linked to the current month's État de compte.
  // Used to show a ✓ marking items that are part of the saved report.
  const currentEtatRecord = useMemo(
    () => (etatsRecords || []).find((r) => r.id === currentEtatId) || null,
    [etatsRecords, currentEtatId],
  );
  const reportedEventIds = useMemo(
    () => new Set(resolveLinkedIds(currentEtatRecord, etatEvenementsLinkField)),
    [currentEtatRecord, etatEvenementsLinkField],
  );
  const reportedRevenuIds = useMemo(
    () => new Set(resolveLinkedIds(currentEtatRecord, etatRevenusLinkField)),
    [currentEtatRecord, etatRevenusLinkField],
  );
  const reportedDepenseIds = useMemo(
    () => new Set(resolveLinkedIds(currentEtatRecord, etatDepensesLinkField)),
    [currentEtatRecord, etatDepensesLinkField],
  );
  // Dépenses section: Dépenses lines are on the État's Dépenses link, negative Revenus lines on its Revenus link.
  const reportedDepenseAndRevenuIds = useMemo(
    () => new Set([...reportedDepenseIds, ...reportedRevenuIds]),
    [reportedDepenseIds, reportedRevenuIds],
  );

  // IDs of Événements / Revenus linked to an État de compte OTHER than the current month's one.
  // These are already reconciled elsewhere and must never be re-linked (prevents double-linking).
  const reconciledEventIdsElsewhere = useMemo(() => {
    const set = new Set();
    if (!etatsRecords || !etatEvenementsLinkField) return set;
    for (const rec of etatsRecords) {
      if (rec.id === currentEtatId) continue;
      const links = rec.getCellValue(etatEvenementsLinkField);
      if (Array.isArray(links)) for (const l of links) if (l && l.id) set.add(l.id);
    }
    return set;
  }, [etatsRecords, etatEvenementsLinkField, currentEtatId]);

  const reconciledRevenuIdsElsewhere = useMemo(() => {
    const set = new Set();
    if (!etatsRecords || !etatRevenusLinkField) return set;
    for (const rec of etatsRecords) {
      if (rec.id === currentEtatId) continue;
      const links = rec.getCellValue(etatRevenusLinkField);
      if (Array.isArray(links)) for (const l of links) if (l && l.id) set.add(l.id);
    }
    return set;
  }, [etatsRecords, etatRevenusLinkField, currentEtatId]);

  const reconciledDepenseIdsElsewhere = useMemo(() => {
    const set = new Set();
    if (!etatsRecords || !etatDepensesLinkField) return set;
    for (const rec of etatsRecords) {
      if (rec.id === currentEtatId) continue;
      for (const id of resolveLinkedIds(rec, etatDepensesLinkField)) set.add(id);
    }
    return set;
  }, [etatsRecords, etatDepensesLinkField, currentEtatId]);

  // --- Records of the period ---
  // The selected month PLUS earlier records never put on an État de compte (rattrapages); future
  // records and records reconciled on another État are left out (see filterForPeriod).

  const spectacleName = selectedSpectacle?.name;

  const spectacleEvenements = useMemo(() => filterForPeriod(evenementsRecords, {
    spectacleField: evenementSpectacleIdField, spectacleId: selectedSpectacleId, spectacleName,
    dateFields: [evenementDateField], year, month, excludeIds: reconciledEventIdsElsewhere,
  }), [evenementsRecords, evenementSpectacleIdField, selectedSpectacleId, spectacleName, evenementDateField, year, month, reconciledEventIdsElsewhere]);

  // --- Bookings (projets) ---
  // When the Projets links are configured, a Revenus / Dépenses line tied to a projet (through its
  // facture) or to an event follows it: it shows when the projet's events are in the report (the
  // interface filter decides which events, e.g. Statut du booking Terminé / Compensé), whatever
  // the line's date. Keys: "p:<projetId>", "e:<eventId>".
  const factureProjets = useMemo(() => {
    const map = new Map();
    if (!factureProjetsLinkField) return map;
    for (const f of facturesRecords || []) map.set(f.id, resolveLinkedIds(f, factureProjetsLinkField));
    return map;
  }, [facturesRecords, factureProjetsLinkField]);

  const projetsOn = !!(evenementProjetsLinkField && factureProjetsLinkField);
  const eventKeys = (ev) => [
    `e:${ev.id}`,
    ...(evenementProjetsLinkField ? resolveLinkedIds(ev, evenementProjetsLinkField).map((id) => `p:${id}`) : []),
  ];
  // `eventAlone`: the event link counts even without the Projets links (bases where the statut is
  // on the event itself, with no projet).
  const lineKeys = (factureLinkField, eventLinkField, eventAlone = false) => (rec) => {
    const keys = [];
    if (projetsOn && factureLinkField) {
      for (const fid of resolveLinkedIds(rec, factureLinkField)) {
        for (const pid of factureProjets.get(fid) || []) keys.push(`p:${pid}`);
      }
    }
    if ((projetsOn || eventAlone) && eventLinkField) for (const id of resolveLinkedIds(rec, eventLinkField)) keys.push(`e:${id}`);
    return keys;
  };
  const revenuKeys = useMemo(
    () => lineKeys(revenusFactureLinkField, revenusEvenementLinkField),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projetsOn, factureProjets, revenusFactureLinkField, revenusEvenementLinkField],
  );
  const depenseKeys = useMemo(
    () => lineKeys(depensesFactureLinkField, depensesEvenementLinkField, true),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projetsOn, factureProjets, depensesFactureLinkField, depensesEvenementLinkField],
  );

  // Bookings of the events shown in this report.
  const shownKeys = useMemo(() => {
    const set = new Set();
    for (const ev of spectacleEvenements) for (const k of eventKeys(ev)) set.add(k);
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spectacleEvenements, evenementProjetsLinkField]);

  // Bookings already reported on an État of this spectacle dated before this month: their late lines
  // (invoiced after the report, e.g. an overage) land on this report. États of other spectacles are
  // skipped, or their late lines would land here too.
  const reportedKeys = useMemo(() => {
    const set = new Set();
    if (!(projetsOn || depensesEvenementLinkField) || !etatsRecords || !etatEvenementsLinkField || !etatDateField || !etatSpectacleLinkField) return set;
    const evById = new Map((evenementsRecords || []).map((r) => [r.id, r]));
    for (const etat of etatsRecords) {
      if (etat.id === currentEtatId) continue;
      if (!resolveLinkedIds(etat, etatSpectacleLinkField).includes(selectedSpectacleId)) continue;
      if (!isBeforePeriod(etat.getCellValue(etatDateField), year, month)) continue;
      for (const id of resolveLinkedIds(etat, etatEvenementsLinkField)) {
        const ev = evById.get(id);
        for (const k of ev ? eventKeys(ev) : [`e:${id}`]) set.add(k);
      }
    }
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projetsOn, depensesEvenementLinkField, etatsRecords, etatEvenementsLinkField, etatDateField, etatSpectacleLinkField, selectedSpectacleId, evenementsRecords, evenementProjetsLinkField, currentEtatId, year, month]);

  // Revenus = invoice lines. A line without its own date takes the fallback date (e.g. the date
  // of its représentation) instead of dropping out of every month.
  const spectacleRevenusAll = useMemo(() => filterLinesForReport(revenusRecords, {
    bookingKeys: revenuKeys, shownKeys, reportedKeys,
    spectacleField: revenusSpectacleIdField, spectacleId: selectedSpectacleId, spectacleName,
    dateFields: [revenusDateField, revenusDateFallbackField], year, month, excludeIds: reconciledRevenuIdsElsewhere,
  }), [revenusRecords, revenuKeys, shownKeys, reportedKeys, revenusSpectacleIdField, selectedSpectacleId, spectacleName, revenusDateField, revenusDateFallbackField, year, month, reconciledRevenuIdsElsewhere]);

  const spectacleRevenusVisible = spectacleRevenusAll;
  const spectacleRevenus = useMemo(
    () => revenusMontantField
      ? spectacleRevenusVisible.filter((r) => (Number(r.getCellValue(revenusMontantField)) || 0) >= 0)
      : spectacleRevenusVisible,
    [spectacleRevenusVisible, revenusMontantField],
  );

  // Dépenses come from the Dépenses table when it is configured; otherwise (legacy bases) from
  // Revenus lines with a negative montant. `dep` carries the fields of whichever source is used.
  const dep = depensesTable
    ? {
        montantField: depensesMontantField,
        categorieField: depensesCompteField,
        descriptionField: depensesDescriptionField,
      }
    : {
        montantField: revenusMontantField,
        categorieField: revenusCategorieField,
        descriptionField: revenusDescriptionField,
      };

  const spectacleDepenses = useMemo(() => {
    if (!depensesTable) {
      return revenusMontantField
        ? spectacleRevenusVisible.filter((r) => (Number(r.getCellValue(revenusMontantField)) || 0) < 0)
        : [];
    }
    return filterLinesForReport(depensesRecords, {
      bookingKeys: depenseKeys, shownKeys, reportedKeys,
      spectacleField: depensesSpectacleField, spectacleId: selectedSpectacleId, spectacleName,
      dateFields: [depensesDateField, depensesDateFallbackField], year, month, excludeIds: reconciledDepenseIdsElsewhere,
      anyDate: true,
    }).filter((r) => !depensesMontantField || (Number(r.getCellValue(depensesMontantField)) || 0) !== 0);
  }, [depensesTable, depensesRecords, depenseKeys, shownKeys, reportedKeys, depensesSpectacleField, depensesMontantField, depensesDateField, depensesDateFallbackField,
    selectedSpectacleId, spectacleName, year, month, reconciledDepenseIdsElsewhere, spectacleRevenusVisible, revenusMontantField]);

  // Map (record id → ISO date) for display and export, with the same fallback as the filter.
  const revenusFactureDates = useMemo(() => {
    const map = new Map();
    for (const rec of spectacleRevenusVisible) {
      map.set(rec.id, (readDateIso(rec, revenusDateField, revenusDateFallbackField) || "").slice(0, 10));
    }
    for (const rec of depensesTable ? spectacleDepenses : []) {
      map.set(rec.id, (readDateIso(rec, depensesDateField, depensesDateFallbackField) || "").slice(0, 10));
    }
    return map;
  }, [spectacleRevenusVisible, revenusDateField, revenusDateFallbackField, depensesTable, spectacleDepenses, depensesDateField, depensesDateFallbackField]);

  // Revenus lines with a negative montant (e.g. a "Dépense artiste" item on an event's invoice) are
  // dépenses, also when the Dépenses table is configured: listed and counted with the dépenses (as
  // positive amounts), never with the revenus. They stay linked to the État through its Revenus link.
  const negativeRevenuEntries = useMemo(() => {
    if (!depensesTable || !revenusMontantField) return [];
    return spectacleRevenusVisible
      .filter((r) => (Number(r.getCellValue(revenusMontantField)) || 0) < 0)
      .map((r) => ({
        id: r.id,
        dateIso: revenusFactureDates.get(r.id) || "",
        cat: revenusCategorieField ? r.getCellValueAsString(revenusCategorieField) : "",
        desc: revenusDescriptionField ? r.getCellValueAsString(revenusDescriptionField) : "",
        m: Math.abs(Number(r.getCellValue(revenusMontantField)) || 0),
      }));
  }, [depensesTable, spectacleRevenusVisible, revenusMontantField, revenusFactureDates, revenusCategorieField, revenusDescriptionField]);

  // --- Categories ---

  const revenusCategories = useMemo(
    () => getSelectOptions(revenusCategorieField, []),
    [revenusCategorieField],
  );
  const taxesChoices = useMemo(
    () => getSelectOptions(revenusTaxesField, []),
    [revenusTaxesField],
  );

  // --- KPIs ---
  //
  // Revenus KPI = sum(Cachet + Remise) over events of the period — only when those fields are
  //               configured
  //             + Revenus (invoice lines) with montant > 0, excluded Types left out
  //             + saisies "revenu"
  // Dépenses KPI = sum(Commission) over events of the period
  //             + dépenses of the period (Dépenses table) + Revenus with montant < 0
  //             + saisies "depense"

  const sumField = (records, field) => {
    if (!field) return 0;
    return records.reduce((s, r) => s + (Number(r.getCellValue(field)) || 0), 0);
  };

  const eventCachetTotal = useMemo(
    () => sumField(spectacleEvenements, evenementCachetField),
    [spectacleEvenements, evenementCachetField],
  );
  const eventRemiseTotal = useMemo(
    () => sumField(spectacleEvenements, evenementRemiseField),
    [spectacleEvenements, evenementRemiseField],
  );
  const eventCommissionTotal = useMemo(
    () => sumField(spectacleEvenements, evenementCommissionField),
    [spectacleEvenements, evenementCommissionField],
  );

  const saisiesTotal = (type) => saisies
    .filter((r) => (type === "depense") === (r.type === "depense"))
    .reduce((s, r) => {
      const v = parseFloat(String(r.montant || "").replace(",", "."));
      return s + (isNaN(v) ? 0 : v);
    }, 0);

  const totalRevenus = useMemo(() => {
    const fromEvents = eventCachetTotal + eventRemiseTotal;
    const fromVisible = revenusMontantField
      ? spectacleRevenusVisible.reduce((s, r) => {
          const v = Number(r.getCellValue(revenusMontantField)) || 0;
          return v > 0 ? s + v : s;
        }, 0)
      : 0;
    return fromEvents + fromVisible + saisiesTotal("revenu");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventCachetTotal, eventRemiseTotal, spectacleRevenusVisible, revenusMontantField, saisies]);

  const depMontantField = dep.montantField;
  const totalDepenses = useMemo(() => {
    const fromEvents = Math.abs(eventCommissionTotal);
    const fromDepenses = depMontantField
      ? spectacleDepenses.reduce((s, r) => s + Math.abs(Number(r.getCellValue(depMontantField)) || 0), 0)
      : 0;
    const fromNegativeRevenus = negativeRevenuEntries.reduce((s, e) => s + e.m, 0);
    return fromEvents + fromDepenses + fromNegativeRevenus + saisiesTotal("depense");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventCommissionTotal, spectacleDepenses, depMontantField, negativeRevenuEntries, saisies]);

  // --- Rapports par événement ---

  // Every event of the spectacle, whatever its date or État de compte: this report only
  // downloads, so it can't conflict with the monthly statement.
  const allSpectacleEvenements = useMemo(() => {
    if (!evenementsRecords || !selectedSpectacleId) return [];
    if (!evenementSpectacleIdField) return evenementsRecords;
    return evenementsRecords.filter((rec) =>
      belongsToSpectacle(rec, evenementSpectacleIdField, selectedSpectacleId, selectedSpectacle?.name),
    );
  }, [evenementsRecords, evenementSpectacleIdField, selectedSpectacleId, selectedSpectacle]);

  const etatEventIds = useMemo(() => {
    const set = new Set();
    for (const rec of etatsRecords || []) for (const id of resolveLinkedIds(rec, etatEvenementsLinkField)) set.add(id);
    return set;
  }, [etatsRecords, etatEvenementsLinkField]);

  // Template = attachment on the spectacle's producteur (Organismes); built-in default otherwise.
  const producteur = useMemo(() => {
    const spectacleRec = (spectaclesRecords || []).find((r) => r.id === selectedSpectacleId);
    const [producteurId] = resolveLinkedIds(spectacleRec, spectacleProducteurField);
    const rec = organismesTable ? (organismesRecords || []).find((r) => r.id === producteurId) : null;
    const att = rec && organismeTemplateField ? rec.getCellValue(organismeTemplateField) : null;
    const url = Array.isArray(att) && att[0] ? att[0].url : null;
    const name = rec ? rec.name : "";
    return {
      name,
      template: {
        url,
        label: url
          ? `Template : ${att[0].filename || "pièce jointe"} (${name})`
          : `Template par défaut — aucun template sur ${name ? `le producteur ${name}` : "le producteur"}`,
      },
    };
  }, [spectaclesRecords, selectedSpectacleId, spectacleProducteurField, organismesTable, organismesRecords, organismeTemplateField]);

  const eventReportsCfg = useMemo(() => ({
    dateField: evenementDateField,
    lieuField: evenementLieuField,
    revenusEvenementLinkField,
    revenusMontantField,
    revenusCompteField,
    revenusDateField,
    revenusDateFallbackField,
    revenusDescriptionField,
    // Dépenses table (optional): each event gets the lines linked to it.
    depensesEvenementLinkField: depensesTable ? depensesEvenementLinkField : null,
    depensesMontantField,
    depensesCompteField,
    depensesDateField,
    depensesDateFallbackField,
    depensesDescriptionField,
    // Same commission field as the monthly report, shown as e.g. "Commission 7e Ciel".
    commissionField: evenementCommissionField,
    commissionLabel: producteur.name ? `Commission ${producteur.name}` : "Commission",
  }), [
    evenementDateField, evenementLieuField, revenusEvenementLinkField, revenusMontantField, revenusCompteField,
    revenusDateField, revenusDateFallbackField, revenusDescriptionField, depensesTable, depensesEvenementLinkField,
    depensesMontantField, depensesCompteField, depensesDateField, depensesDateFallbackField, depensesDescriptionField,
    evenementCommissionField, producteur.name,
  ]);

  // --- Save (create 1 Facture + 1 Revenu item per saisie row) ---

  const handleSave = async () => {
    if (saving) return;
    const validRows = saisies.filter((r) => {
      const v = parseFloat(String(r.montant || "").replace(",", "."));
      return r.categorieId && !isNaN(v) && v !== 0;
    });
    if (validRows.length === 0) {
      setSavedMsg("Aucune ligne valide à sauvegarder (catégorie + montant requis).");
      return;
    }
    if (!selectedSpectacleId) {
      setSavedMsg("Aucun spectacle sélectionné.");
      return;
    }
    setSaving(true);
    setSavedMsg(null);
    try {
      const fallbackDate = monthIsoDate(year, month);
      // Organisme to stamp on each Facture = the selected Spectacle's Producteur (fallback Organismes).
      const selectedSpectacleRecord = (spectaclesRecords || []).find((r) => r.id === selectedSpectacleId) || null;
      const organisationLinks = (selectedSpectacleRecord && spectacleProducteurField)
        ? resolveLinkedIds(selectedSpectacleRecord, spectacleProducteurField).map((id) => ({ id }))
        : [];
      let created = 0;
      for (const row of validRows) {
        const rawV = Math.abs(parseFloat(String(row.montant).replace(",", ".")));
        // Dépense type stores the amount as negative on the Revenu (Dépenses = revenus négatifs).
        const v = row.type === "depense" ? -rawV : rawV;
        const factureFields = {};
        if (factureDateWriteField) factureFields[factureDateWriteField.id] = row.date || fallbackDate;
        if (factureSpectacleLinkField) factureFields[factureSpectacleLinkField.id] = [{ id: selectedSpectacleId }];
        if (factureDescriptionField && row.description) factureFields[factureDescriptionField.id] = row.description;
        if (factureOrganisationField && organisationLinks.length) factureFields[factureOrganisationField.id] = organisationLinks;
        const [factureId] = await facturesTable.createRecordsAsync([{ fields: factureFields }]);

        const revenuFields = {};
        if (revenusFactureLinkField) revenuFields[revenusFactureLinkField.id] = [{ id: factureId }];
        if (revenusSpectacleLinkField) revenuFields[revenusSpectacleLinkField.id] = [{ id: selectedSpectacleId }];
        // Date is intentionally NOT written to the Revenu — revenusDateField is typically a lookup
        // from the linked Facture and is read-only. The date is set on the Facture only.
        if (revenusMontantField) revenuFields[revenusMontantField.id] = v;
        if (revenusDescriptionField && row.description) revenuFields[revenusDescriptionField.id] = row.description;
        if (revenusCategorieField && row.categorieId) {
          // Resolve option name so we can pass both id+name (SDK is strict about single-select format).
          const opt = revenusCategorieField.options?.choices?.find((c) => c.id === row.categorieId);
          revenuFields[revenusCategorieField.id] = opt
            ? { id: opt.id, name: opt.name }
            : { id: row.categorieId };
        }
        if (revenusTaxesField && row.taxes) {
          const opt = revenusTaxesField.options?.choices?.find((c) => c.id === row.taxes);
          revenuFields[revenusTaxesField.id] = opt
            ? { id: opt.id, name: opt.name }
            : { id: row.taxes };
        }
        await revenusTable.createRecordsAsync([{ fields: revenuFields }]);
        created += 1;
      }
      setSaisies([]);
      setSavedMsg(`${created} saisie${created > 1 ? "s" : ""} sauvegardée${created > 1 ? "s" : ""}.`);
    } catch (err) {
      console.error("Save failed:", err);
      setSavedMsg(`Erreur : ${err.message || err}`);
    } finally {
      setSaving(false);
    }
  };

  // --- Export ---

  const handleExport = async () => {
    if (!selectedSpectacle) return;
    setSavedMsg("Récupération du template…");
    let templateUrl;
    try {
      templateUrl = await fetchTemplateUrlForBase(base.id, templatesPat);
    } catch (err) {
      console.error("Template fetch failed:", err);
      setSavedMsg(`Erreur template : ${err.message || err}`);
      return;
    }
    setSavedMsg("Génération du rapport…");
    try {
      await exportFromTemplate({
        templateUrl,
        spectacleName: selectedSpectacle.name,
        year, month,
        totals: {
          revenus: totalRevenus,
          depenses: totalDepenses,
          solde: totalRevenus - totalDepenses,
        },
        evenements: spectacleEvenements,
        evenementFieldsConfig,
        evenementsTable,
        evenementDateField,
        revenus: spectacleRevenus,
        revenusMontantField,
        revenusCategorieField,
        revenusDescriptionField,
        revenusFactureDates,
        depenses: spectacleDepenses,
        depensesFields: dep,
        saisies,
        depenseEntries: negativeRevenuEntries,
      });
      setSavedMsg("Rapport téléchargé.");
    } catch (err) {
      console.error("Export failed:", err);
      setSavedMsg(`Erreur export : ${err.message || err}`);
    }
  };

  // Combined "Créer/Recalculer le rapport" action, run before the État de compte snapshot:
  //   1. Download the Excel (with any unsaved saisies injected), then
  //   2. Persist the saisies to Airtable (only when there is at least one valid row).
  // Both steps swallow their own errors (handleExport/handleSave never throw), so a failure in
  // one does not block the others — matching the "continue anyway" behavior.
  const handleReportActions = async () => {
    await handleExport();
    const hasValidSaisies = saisies.some((r) => {
      const v = parseFloat(String(r.montant || "").replace(",", "."));
      return r.categorieId && !isNaN(v) && v !== 0;
    });
    if (hasValidSaisies) await handleSave();
  };

  // --- Render ---

  if (!selectedSpectacle) {
    const q = spectacleSearch.trim().toLowerCase();
    const filteredSpectacles = q
      ? spectacles.filter((s) =>
          (s.name && s.name.toLowerCase().includes(q)) ||
          (s.subtitle && s.subtitle.toLowerCase().includes(q)),
        )
      : spectacles;
    return (
      <div className="min-h-screen bg-gray-gray50 dark:bg-gray-gray800 p-4 sm:p-6">
        <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
          <h1 className="text-2xl font-display font-bold text-gray-gray700 dark:text-gray-gray100">
            Rapports — Sélectionne un spectacle
          </h1>
          <div className="relative">
            <input
              type="text"
              value={spectacleSearch}
              onChange={(e) => setSpectacleSearch(e.target.value)}
              placeholder="Rechercher un spectacle…"
              className="bg-white dark:bg-gray-gray700 border border-gray-gray200 dark:border-gray-gray600 rounded px-3 py-2 pr-8 text-sm text-gray-gray700 dark:text-gray-gray100 w-72"
            />
            {spectacleSearch && (
              <button
                onClick={() => setSpectacleSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-gray500 hover:text-gray-gray700"
                title="Effacer"
              >
                ✕
              </button>
            )}
          </div>
        </div>
        {filteredSpectacles.length === 0 ? (
          <div className="text-gray-gray500">
            {spectacles.length === 0 ? "Aucun spectacle disponible." : "Aucun résultat."}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {filteredSpectacles.map((s) => (
              <SpectacleCard key={s.id} {...s} onClick={() => setSelectedSpectacleId(s.id)} />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-gray50 dark:bg-gray-gray800 p-4 sm:p-6 pb-20">
      <div className="flex items-center gap-3 mb-4 flex-wrap">
        <button
          onClick={() => setSelectedSpectacleId(null)}
          className="text-sm text-blue-blue hover:underline"
        >
          ← Retour
        </button>
        <h1 className="text-2xl font-display font-bold text-gray-gray700 dark:text-gray-gray100">
          {selectedSpectacle.name}
        </h1>
        <div className="ml-auto inline-flex rounded border border-gray-gray200 dark:border-gray-gray600 overflow-hidden text-sm">
          {[["mensuel", "Rapport mensuel"], ["evenements", "Rapports par événement"]].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setMode(key)}
              className={mode === key
                ? "px-3 py-1.5 bg-blue-blue text-white"
                : "px-3 py-1.5 bg-white dark:bg-gray-gray700 text-gray-gray700 dark:text-gray-gray100"}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {mode === "evenements" ? (
        <EventReportsPanel
          events={allSpectacleEvenements}
          revenusRecords={revenusRecordsRaw}
          depensesRecords={depensesTable ? depensesRecords : []}
          cfg={eventReportsCfg}
          spectacleName={selectedSpectacle.name}
          producteurName={producteur.name}
          template={producteur.template}
          etatEventIds={etatEventIds}
        />
      ) : (
      <>
      <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm p-4 mb-4">
        <PeriodPicker year={year} month={month} onChangeYear={setYear} onChangeMonth={setMonth} />
      </div>

      <h2 className="text-4xl font-display font-bold text-gray-gray700 dark:text-gray-gray100 mb-4 text-center">
        {MONTHS_FR[month - 1]} {year}
      </h2>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        <KpiTile label="Total Revenus" value={totalRevenus} accent="green" />
        <KpiTile label="Total Dépenses" value={totalDepenses} accent="red" />
        <KpiTile label="Solde" value={totalRevenus - totalDepenses} accent="blue" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
        {showSaisies && (
        <div className="lg:col-span-2 bg-white dark:bg-gray-gray700 rounded-lg shadow-sm p-4">
          <SaisiesEditor
            title="Saisies à la volée"
            rows={saisies}
            onChange={setSaisies}
            revenusCategories={revenusCategories}
            taxesChoices={taxesChoices}
            monthName={`${MONTHS_FR[month - 1]} ${year}`}
            defaultDate={monthIsoDate(year, month)}
          />
          {savedMsg && (
            <div className="flex items-center justify-end mt-3">
              <span className="text-sm text-gray-gray600 dark:text-gray-gray200">{savedMsg}</span>
            </div>
          )}
        </div>
        )}
        {etatsTable && (
          <div className={showSaisies ? "lg:col-span-1" : "lg:col-span-3"}>
            <EtatDeCompteUpload
              etatsTable={etatsTable}
              etatsRecords={etatsRecords}
              spectacleId={selectedSpectacleId}
              spectacleName={selectedSpectacle.name}
              year={year}
              month={month}
              etatSpectacleLinkField={etatSpectacleLinkField}
              etatDateField={etatDateField}
              etatAttachmentField={etatAttachmentField}
              etatTotalRevenusField={etatTotalRevenusField}
              etatTotalDepensesField={etatTotalDepensesField}
              etatEvenementsLinkField={etatEvenementsLinkField}
              etatRevenusLinkField={etatRevenusLinkField}
              evenementIds={spectacleEvenements.map((r) => r.id)}
              revenusIds={spectacleRevenusAll.map((r) => r.id)}
              etatDepensesLinkField={depensesTable ? etatDepensesLinkField : null}
              depensesIds={spectacleDepenses.map((r) => r.id)}
              kpis={{ revenus: totalRevenus, depenses: totalDepenses, solde: totalRevenus - totalDepenses }}
              onBeforeSnapshot={handleReportActions}
            />
          </div>
        )}
      </div>

      <h2 className="text-2xl font-display font-bold text-gray-gray700 dark:text-gray-gray100 mt-2 mb-3">
        Événements
      </h2>
      <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm p-4 mb-4">
        <EvenementsList
          evenements={spectacleEvenements}
          evenementsTable={evenementsTable}
          fieldsConfig={evenementFieldsConfig}
          dateField={evenementDateField}
          reportedIds={reportedEventIds}
          year={year}
          month={month}
        />
      </div>

      <h2 className="text-2xl font-display font-bold text-gray-gray700 dark:text-gray-gray100 mt-2 mb-3">
        Revenus
      </h2>
      <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm p-4 mb-4">
        <RevenusByCategory
          revenus={spectacleRevenus}
          montantField={revenusMontantField}
          categorieField={revenusCategorieField}
          descriptionField={revenusDescriptionField}
          revenusFactureDates={revenusFactureDates}
          reportedIds={reportedRevenuIds}
          year={year}
          month={month}
          totalLabel="Total revenus"
        />
      </div>

      <h2 className="text-2xl font-display font-bold text-gray-gray700 dark:text-gray-gray100 mt-2 mb-3">
        Dépenses
      </h2>
      <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm p-4 mb-6">
        <RevenusByCategory
          revenus={spectacleDepenses}
          montantField={dep.montantField}
          categorieField={dep.categorieField}
          descriptionField={dep.descriptionField}
          fournisseurField={depensesTable ? depensesFournisseurField : null}
          revenusFactureDates={revenusFactureDates}
          reportedIds={depensesTable ? reportedDepenseAndRevenuIds : reportedRevenuIds}
          year={year}
          month={month}
          extraEntries={negativeRevenuEntries}
          totalLabel="Total dépenses"
        />
      </div>
      </>
      )}
    </div>
  );
}

initializeBlock({ interface: () => <ProjectReportApp /> });
