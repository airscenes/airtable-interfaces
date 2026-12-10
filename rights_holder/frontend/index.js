import { useState, useMemo, useRef, useCallback, useEffect, Fragment } from "react";
import {
  initializeBlock,
  useRecords,
  useCustomProperties,
  expandRecord,
} from "@airtable/blocks/interface/ui";
import { FieldType } from "@airtable/blocks/interface/models";
import { pdf } from "@react-pdf/renderer";
import {
  MONTHS_FR, linkedIds,
  useComptes, compteIdByCode,
} from "./canalPeriod";
import {
  buildCandidates, ayantsByCanal, firstLinkedId, etatDate,
  factureFields, ligneFields, invoiceNumero, isPendingNumero, completeNumero, periodKeyOf, periodLabelOf, todayIso, round2, parseComptesParCode, taxesChoice,
} from "./invoices";
import { InvoicePdf } from "./invoicePdf";
import "./style.css";

// Ayant-droit invoices (« Paiements aux ayants-droits »). From the États de compte not yet
// invoiced (closed in artist_report, any date), creates one expense facture per Organisme
// with one Dépense line per ticked État (solde × part), lists the ayant-droit factures
// (filterable by the year / month of their États) with their Facturé / Payé tags (from
// Statut) and downloads each one as a PDF.

const fmtCurrency = (v) =>
  v == null || (typeof v === "number" && isNaN(v))
    ? "—"
    : `${Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
const fmtPct = (v) => `${((Number(v) || 0) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;
// Keeps accents and spaces; only drops characters forbidden in file names (Windows / macOS).
const safeFileName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim();

// --- Custom properties ---

// Field pickers bind to the table chosen in the settings (`current`), else to a guess
// by name. defaultValue is only set when a field is found (undefined breaks the SDK).
// Enum value of contactsFilterValue meaning "no filter".
const ALL_CONTACTS = "__all__";
const TABLE_KEYS = ["canauxTable", "depensesTable", "ayantsTable", "etatsTable", "comptesTable", "facturesTable", "contactsTable", "organismesTable"];

function getCustomProperties(base, current = {}) {
  const tables = base.tables;
  const findTable = (...keywords) =>
    tables.find((t) => keywords.some((k) => t.name.toLowerCase().includes(k.toLowerCase())));
  const exact = (name) => tables.find((t) => t.name.toLowerCase() === name.toLowerCase());
  const fld = (table, ...names) => {
    if (!table) return undefined;
    for (const n of names) {
      const f = table.fields.find((x) => x.name.toLowerCase() === n.toLowerCase());
      if (f) return f;
    }
    return undefined;
  };
  const anyField = () => true;

  const canauxGuess = exact("canaux") || findTable("canal", "canaux") || tables[0];
  const depensesGuess = exact("dépenses") || findTable("depense", "dépense") || tables[0];
  const ayantsGuess = findTable("ayant") || tables[0];
  const etatsGuess = exact("états de compte") || findTable("état", "etat") || tables[0];
  const comptesGuess = exact("comptes") || findTable("compte") || tables[0];
  const facturesGuess = exact("factures") || findTable("facture") || tables[0];
  const canauxTable = current.canauxTable || canauxGuess;
  const depensesTable = current.depensesTable || depensesGuess;
  const ayantsTable = current.ayantsTable || ayantsGuess;
  const etatsTable = current.etatsTable || etatsGuess;
  const comptesTable = current.comptesTable || comptesGuess;
  const facturesTable = current.facturesTable || facturesGuess;
  // Contacts: the table linked by the Factures « Contacts » field, else a table named like it.
  const contactsLinkGuess = fld(facturesTable, "Contacts", "Contact");
  const contactsGuess = tables.find((t) => t.id === contactsLinkGuess?.config?.options?.linkedTableId)
    || exact("contacts") || findTable("contact");
  const contactsTable = current.contactsTable || contactsGuess;
  // Organismes: the table linked by the Factures « Organismes » field (tax numbers, bank details).
  const orgLinkGuess = fld(facturesTable, "Organismes", "Organisme");
  const organismesGuess = tables.find((t) => t.id === orgLinkGuess?.config?.options?.linkedTableId)
    || exact("organismes") || findTable("organisme");
  const organismesTable = current.organismesTable || organismesGuess;
  const tableProp = (key, label, guess) => {
    const p = { key, label, type: "table" };
    if (guess) p.defaultValue = guess;
    return p;
  };

  const isSingleSelect = (f) => f.config?.type === FieldType.SINGLE_SELECT;
  const selectField = (key, label, table, ...defaults) => ({ ...field(key, label, table, ...defaults), shouldFieldBeAllowed: isSingleSelect });
  function field(key, label, table, ...defaults) {
    const p = { key, label, type: "field", table, shouldFieldBeAllowed: anyField };
    const d = fld(table, ...defaults);
    if (d) p.defaultValue = d;
    return p;
  }
  const text = (key, label, defaultValue = "") => ({ key, label, type: "string", defaultValue });
  // Filter value: a dropdown of the choices when the filter field is a select, else free text.
  const contactsFilterValueProp = (filterField) => {
    const choices = filterField?.config?.options?.choices;
    const label = "Filtre des contacts — valeur à garder";
    if (!Array.isArray(choices)) {
      return text("contactsFilterValue", `${label} (plusieurs : séparées par des virgules, vide = tous)`, "Équipe 7e Ciel");
    }
    const possibleValues = [{ value: ALL_CONTACTS, label: "(Tous les contacts)" },
      ...choices.map((c) => ({ value: c.name, label: c.name }))];
    const def = choices.find((c) => normKey(c.name) === normKey("Équipe 7e Ciel"));
    return { key: "contactsFilterValue", label, type: "enum", possibleValues, defaultValue: def ? def.name : ALL_CONTACTS };
  };

  // A field property without a table crashes the SDK ("reading 'id'"): drop it instead.
  return [
    // --- États de compte (périodes clôturées) ---
    tableProp("etatsTable", "Table des États de compte", etatsGuess),
    field("etatsCanalLinkField", "Lien Canal (États de compte)", etatsTable, "Canal"),
    field("etatsDateField", "Champ Date (États de compte)", etatsTable, "Date de l'état de compte"),
    field("etatsFermetureField", "Champ Solde fermeture (États de compte) — montant à partager", etatsTable, "Solde soumis"),
    field("etatsFacturesLinkField", "Lien Factures (États de compte) — marque l'état comme facturé", etatsTable, "Factures"),

    // --- Ayants-droits ---
    tableProp("ayantsTable", "Table des Ayants-droits", ayantsGuess),
    field("ayantsCanalLinkField", "Lien Canal (Ayants-droits)", ayantsTable, "Canaux"),
    field("ayantsNomField", "Lien Organismes (Ayants-droits)", ayantsTable, "Organismes"),
    field("ayantsPartField", "Champ Part % (Ayants-droits)", ayantsTable, "parts"),
    field("ayantsNonPayableField", "Case Non payable (Ayants-droits)", ayantsTable, "non_payable"),

    // --- Canaux ---
    tableProp("canauxTable", "Table des Canaux", canauxGuess),
    field("canalCodeField", "Champ code du canal (Canaux) — ex. code_canal", canauxTable, "code_canal"),
    field("canauxProducteurField", "Lien Producteur (Canaux) — détermine le client du PDF", canauxTable, "Producteur"),
    text("clientPrioritaireMotCle", "Client — un producteur dont le nom contient… (prioritaire)", "7ième Ciel"),
    text("clientPrioritaire", "Client — …donne cet organisme (nom exact dans Organismes)", "Disques 7ième Ciel"),
    text("clientDefaut", "Client — sinon, cet organisme (nom exact dans Organismes)", "117 Records"),

    // --- Factures ---
    tableProp("facturesTable", "Table des Factures", facturesGuess),
    field("facturesNumeroField", "Champ Numéro de facture (Factures) — reçoit « no - Organisme - période »", facturesTable, "Numéro de facture"),
    field("facturesNoField", "Champ no automatique (Factures, autonumber)", facturesTable, "no"),
    field("facturesOrganismeField", "Lien Organismes (Factures)", facturesTable, "Organismes"),
    field("facturesContactsField", "Lien Contacts (Factures) — reçoit le contact choisi en haut", facturesTable, "Contacts", "Contact"),
    tableProp("contactsTable", "Table des Contacts (liée par le champ Contacts)", contactsGuess),
    field("contactsFilterField", "Filtre des contacts — champ (Contacts, optionnel)", contactsTable, "Catégorie de contact"),
    contactsFilterValueProp(current.contactsFilterField || fld(contactsTable, "Catégorie de contact")),
    field("facturesDateField", "Champ Date de la facture (Factures)", facturesTable, "Date de la facture"),
    field("facturesTotalField", "Champ Total (Factures, rollup des lignes)", facturesTable, "Total net"),
    selectField("facturesStatutField", "Champ Statut (Factures, single select)", facturesTable, "Statut"),
    text("statutCreeValue", "Statut à la création", "En attente / Soumission"),
    text("statutFactureValue", "Statut une fois le PDF généré (Facturé)", "À payer"),
    text("statutPayeValue", "Statut d'une facture payée", "Payée"),
    selectField("facturesCategorieField", "Champ Catégorie de factures (Factures, single select) — reçoit « Dépenses »", facturesTable, "Catégorie de factures"),
    text("facturesCategorieValue", "Catégorie des factures créées", "Dépenses"),
    field("facturesAttachmentField", "Champ pièce jointe Facture (Factures, optionnel)", facturesTable, "Facture"),
    field("facturesAdresseField", "Champ adresse de l'organisme (Factures, optionnel, pour le PDF)", facturesTable, "Adresse de l'organisme"),

    // --- Dépenses (lignes des factures) ---
    tableProp("depensesTable", "Table des Dépenses", depensesGuess),
    field("depensesCanalLinkField", "Lien Canal (Dépenses)", depensesTable, "Canaux"),
    field("depensesCategorieField", "Lien Comptes (Dépenses)", depensesTable, "Comptes"),
    field("depensesMontantField", "Champ Montant (Dépenses)", depensesTable, "Montant"),
    field("depensesDateWriteField", "Champ Date de facture (Dépenses) — date du jour écrite sur les lignes", depensesTable, "Date de facture"),
    field("depensesFactureLinkField", "Lien Factures (Dépenses)", depensesTable, "Factures"),
    field("depensesNotesField", "Champ Notes (Dépenses, optionnel)", depensesTable, "Notes"),
    selectField("depensesTaxesField", "Champ Taxes applicables (Dépenses, single select) — rempli selon les nos de taxes de l'organisme", depensesTable, "Taxes applicables"),
    text("taxesTpsTvqValue", "Taxes applicables — organisme avec no TPS et TVQ", "TPS/TVQ"),
    text("taxesTpsValue", "Taxes applicables — organisme avec no TPS seulement", "TPS"),
    text("taxesAucuneValue", "Taxes applicables — organisme sans no de taxes", "N/A"),
    field("depensesTpsField", "Champ TPS (Dépenses, montant déjà calculé, pour le PDF)", depensesTable, "TPS"),
    field("depensesTvqField", "Champ TVQ (Dépenses, montant déjà calculé, pour le PDF)", depensesTable, "TVQ"),

    // --- Organismes (fiche de l'ayant-droit, pour le PDF) ---
    tableProp("organismesTable", "Table des Organismes (liée par le champ Organismes des Factures)", organismesGuess),
    field("orgAdresseField", "Champ Adresse (Organismes) — adresse du client", organismesTable, "Adresse"),
    field("orgTpsField", "Champ no de TPS (Organismes)", organismesTable, "TPS"),
    field("orgTvqField", "Champ no de TVQ (Organismes)", organismesTable, "TVQ"),
    field("orgInstitutionField", "Champ Institution (Organismes)", organismesTable, "Institution"),
    field("orgTransitField", "Champ Transit (Organismes)", organismesTable, "Transit"),
    field("orgCompteField", "Champ Numéro bancaire (Organismes)", organismesTable, "Numéro bancaire"),

    // --- Comptes ---
    tableProp("comptesTable", "Table des Comptes", comptesGuess),
    field("comptesNumeroField", "Champ numero_compte (Comptes)", comptesTable, "numero_compte"),
    text("compteAyant", "No de compte des factures d'ayants-droits (par défaut)", "5201"),
    text("comptesParCodeJson", "Comptes par code canal (JSON code → no de compte, ex. {\"-SD\":\"5202\"})", '{"-SD":"5202"}'),

  ].filter((p) => p.type !== "field" || p.table);
}

const REQUIRED = [
  ["etatsTable", "Table des États de compte"], ["etatsCanalLinkField", "Lien Canal (États de compte)"],
  ["etatsDateField", "Date (États de compte)"], ["etatsFermetureField", "Solde fermeture (États de compte)"],
  ["etatsFacturesLinkField", "Lien Factures (États de compte)"],
  ["ayantsTable", "Table des Ayants-droits"], ["ayantsCanalLinkField", "Lien Canal (Ayants-droits)"],
  ["ayantsNomField", "Lien Organismes (Ayants-droits)"], ["ayantsPartField", "Part % (Ayants-droits)"],
  ["canauxTable", "Table des Canaux"],
  ["facturesContactsField", "Lien Contacts (Factures)"], ["contactsTable", "Table des Contacts"],
  ["organismesTable", "Table des Organismes"], ["facturesTable", "Table des Factures"], ["facturesNumeroField", "Numéro de facture (Factures)"],
  ["facturesNoField", "no automatique (Factures)"],
  ["facturesOrganismeField", "Lien Organismes (Factures)"], ["facturesCategorieField", "Catégorie de factures (Factures)"],
  ["depensesTable", "Table des Dépenses"], ["depensesCanalLinkField", "Lien Canal (Dépenses)"],
  ["depensesCategorieField", "Lien Comptes (Dépenses)"], ["depensesMontantField", "Montant (Dépenses)"],
  ["depensesFactureLinkField", "Lien Factures (Dépenses)"],
  ["comptesTable", "Table des Comptes"],
];

// --- Small UI pieces ---

function SelectWithArrow({ value, onChange, children }) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
        className="appearance-none bg-white dark:bg-gray-gray700 border border-gray-gray200
                   dark:border-gray-gray600 rounded px-3 py-1.5 pr-8 text-base
                   text-gray-gray700 dark:text-gray-gray100"
      >
        {children}
      </select>
      <svg className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-gray-gray500" viewBox="0 0 20 20" fill="currentColor">
        <path d="M5.5 7.5l4.5 4.5 4.5-4.5z" />
      </svg>
    </div>
  );
}

// Display filter of the list: year and month of the factures' États (0 = all).
function ListFilter({ value, onChange, years }) {
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <SelectWithArrow value={value.year} onChange={(year) => set({ year })}>
        <option value={0}>Toutes les années</option>
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </SelectWithArrow>
      <SelectWithArrow value={value.month} onChange={(month) => set({ month })}>
        <option value={0}>Tous les mois</option>
        {MONTHS_FR.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
      </SelectWithArrow>
    </div>
  );
}

function Tag({ color, children }) {
  const classes = {
    green: "bg-green-greenLight2 text-green-greenDark1",
    orange: "bg-orange-orangeLight2 text-orange-orangeDark1",
    yellow: "bg-yellow-yellowLight2 text-yellow-yellowDark1",
    gray: "bg-gray-gray100 text-gray-gray600 dark:bg-gray-gray600 dark:text-gray-gray100",
  };
  return (
    <span className={`inline-block px-2 py-0.5 rounded text-sm font-medium whitespace-nowrap ${classes[color] || classes.gray}`}>
      {children}
    </span>
  );
}

function Total({ label, value }) {
  return (
    <div className="text-base text-gray-gray600 dark:text-gray-gray300">
      <span className="font-semibold text-gray-gray700 dark:text-gray-gray100">{label} :</span> {fmtCurrency(value)}
    </div>
  );
}

function ConfigPrompt({ missing }) {
  return (
    <div className="flex items-center justify-center min-h-screen p-8 bg-gray-gray50 dark:bg-gray-gray800">
      <div className="max-w-md text-gray-gray600 dark:text-gray-gray200">
        <p>Configure ces propriétés de l&apos;extension :</p>
        <ul className="list-disc ml-5 mt-2 text-base">
          {missing.map((m) => <li key={m}>{m}</li>)}
        </ul>
      </div>
    </div>
  );
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Lower-case, accent-free, trimmed: used to compare names typed in a setting.
const normKey = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
// Names held by a cell: linked records / multi-selects / lookups → each name, else the cell as text.
function cellNames(rec, field) {
  const v = rec.getCellValue(field);
  const nameOf = (x) => (x && typeof x === "object" ? x.name ?? nameOf(x.value) : String(x ?? ""));
  if (Array.isArray(v)) return v.map(nameOf);
  if (v && typeof v === "object" && "name" in v) return [v.name];
  return [rec.getCellValueAsString(field)];
}
const str = (rec, field) => (rec && field ? rec.getCellValueAsString(field) : "");
const num = (rec, field) => (rec && field ? Number(rec.getCellValue(field)) || 0 : 0);


// --- Create modal ---

function CreateModal({ candidates, unlinked, warnings, onCancel, onCreate, busy }) {
  // Ticked États, keyed "orgId|etatId". Nothing ticked by default: the list holds every
  // État not yet invoiced, whatever its date.
  const key = (c, l) => `${c.orgId}|${l.etatId}`;
  const [checked, setChecked] = useState(() => new Set());
  const [open, setOpen] = useState(() => new Set());
  const allKeys = candidates.flatMap((c) => c.lines.map((l) => key(c, l)));
  const setKeys = (keys, on) => {
    const next = new Set(checked);
    keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
    setChecked(next);
  };
  const toggleOpen = (id) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id); else next.add(id);
    setOpen(next);
  };
  // One facture per Organisme with its ticked États.
  const selected = candidates
    .map((c) => {
      const lines = c.lines.filter((l) => checked.has(key(c, l)));
      return { ...c, lines, total: round2(lines.reduce((s, l) => s + l.montant, 0)) };
    })
    .filter((c) => c.lines.length > 0);
  const total = selected.reduce((s, c) => s + c.total, 0);
  const nEtats = selected.reduce((s, c) => s + c.lines.length, 0);
  const allChecked = allKeys.length > 0 && allKeys.every((k) => checked.has(k));

  return (
    <div className="fixed inset-0 z-30 bg-black/40 flex items-start justify-center p-4 overflow-auto">
      <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-xl w-full max-w-3xl mt-8">
        <div className="p-4 border-b border-gray-gray200 dark:border-gray-gray600">
          <h2 className="text-xl font-display font-bold text-gray-gray700 dark:text-gray-gray100">
            Créer les factures
          </h2>
          <p className="text-base text-gray-gray500 dark:text-gray-gray300 mt-1">
            États de compte pas encore facturés. Cochez ceux à facturer : une facture par ayant-droit,
            une ligne par état de compte (solde × part). Date de la facture : aujourd&apos;hui.
          </p>
        </div>

        <div className="p-4 space-y-3 max-h-[60vh] overflow-auto">
          {warnings.map((w) => (
            <div key={w} className="text-base p-2 rounded bg-orange-orangeLight2 text-orange-orangeDark1">{w}</div>
          ))}
          {candidates.length === 0 && (
            <p className="text-base text-gray-gray500">Rien à facturer : aucun état de compte avec un solde positif qui n&apos;est pas déjà facturé.</p>
          )}
          {allKeys.length > 1 && (
            <label className="flex items-center gap-2 text-base">
              <input type="checkbox" checked={allChecked} onChange={() => setKeys(allKeys, !allChecked)} />
              Tout cocher
            </label>
          )}
          {candidates.map((c) => {
            const keys = c.lines.map((l) => key(c, l));
            const n = keys.filter((k) => checked.has(k)).length;
            const sel = selected.find((x) => x.orgId === c.orgId);
            return (
              <div key={c.orgId} className="border border-gray-gray200 dark:border-gray-gray600 rounded">
                <div className="flex items-center gap-3 p-2">
                  <input
                    type="checkbox"
                    checked={n === keys.length}
                    ref={(el) => { if (el) el.indeterminate = n > 0 && n < keys.length; }}
                    onChange={() => setKeys(keys, n < keys.length)}
                  />
                  <button className="flex-1 text-left text-base font-medium text-gray-gray700 dark:text-gray-gray100" onClick={() => toggleOpen(c.orgId)}>
                    {open.has(c.orgId) ? "▾" : "▸"} {c.nom}
                    <span className="ml-2 text-sm text-gray-gray400">
                      {n}/{c.lines.length} état{c.lines.length > 1 ? "s" : ""} de compte · {periodLabelOf(c.lines.map((l) => l.etatDate))}
                    </span>
                  </button>
                  <span className="text-base font-semibold">{fmtCurrency(sel ? sel.total : 0)}</span>
                </div>
                {open.has(c.orgId) && (
                  <table className="w-full text-sm mb-2">
                    <tbody>
                      {c.lines.map((l) => {
                        const k = key(c, l);
                        return (
                          <tr key={l.etatId} className="text-gray-gray600 dark:text-gray-gray300">
                            <td className="pl-8 py-1 w-6">
                              <input type="checkbox" checked={checked.has(k)} onChange={() => setKeys([k], !checked.has(k))} />
                            </td>
                            <td className="py-1">{l.canalName}{l.code ? ` (${l.code})` : ""}</td>
                            <td className="whitespace-nowrap">État du {l.etatDate || "?"}</td>
                            <td className="text-right whitespace-nowrap">{fmtCurrency(l.solde)} × {fmtPct(l.part)}</td>
                            <td className="text-right pr-3 whitespace-nowrap">{fmtCurrency(l.montant)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
          {unlinked.length > 0 && (
            <details className="text-base text-red-redDark1">
              <summary className="cursor-pointer">{unlinked.length} ayant(s)-droit(s) sans organisme lié (exclus)</summary>
              <ul className="list-disc ml-6 mt-1 text-sm">
                {unlinked.map((u, i) => <li key={i}>{u.canalName} — {u.nom}</li>)}
              </ul>
            </details>
          )}
        </div>

        <div className="p-4 border-t border-gray-gray200 dark:border-gray-gray600 flex items-center justify-between gap-3">
          <span className="text-base text-gray-gray600 dark:text-gray-gray300">
            {selected.length} facture{selected.length > 1 ? "s" : ""} · {nEtats} état{nEtats > 1 ? "s" : ""} · {fmtCurrency(total)}
          </span>
          <div className="flex gap-2">
            <button className="px-3 py-1.5 text-base rounded border border-gray-gray200 dark:border-gray-gray600" onClick={onCancel} disabled={busy}>
              Annuler
            </button>
            <button
              className="px-3 py-1.5 text-base rounded bg-blue-blue text-white disabled:opacity-50"
              disabled={busy || selected.length === 0}
              onClick={() => onCreate(selected)}
            >
              {busy ? "Création…" : "Créer les factures"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// --- Main page ---

function RightsApp({ cfg }) {
  const {
    canauxTable, depensesTable, ayantsTable, etatsTable, facturesTable, comptesTable,
    comptesNumeroField, canalCodeField, compteAyant, comptesParCodeJson,
    etatsCanalLinkField, etatsFacturesLinkField,
    depensesCanalLinkField, depensesCategorieField, depensesMontantField, depensesFactureLinkField,
    facturesNumeroField, facturesOrganismeField, facturesDateField, facturesTotalField,
    facturesStatutField, statutCreeValue, statutFactureValue, statutPayeValue, facturesAttachmentField,
    facturesAdresseField, contactsTable, organismesTable,
    depensesTpsField, depensesTvqField, facturesNoField, canauxProducteurField, orgAdresseField,
    clientPrioritaireMotCle, clientPrioritaire, clientDefaut, orgTpsField, orgTvqField, orgInstitutionField, orgTransitField, orgCompteField, contactsFilterField, contactsFilterValue,
  } = cfg;

  const canauxRecords = useRecords(canauxTable);
  const depensesRecords = useRecords(depensesTable);
  const ayantsRecords = useRecords(ayantsTable);
  const etatsRecords = useRecords(etatsTable);
  const facturesRecords = useRecords(facturesTable);
  const contactsRecords = useRecords(contactsTable);
  const organismesRecords = useRecords(organismesTable);
  const orgRecById = useMemo(() => new Map((organismesRecords || []).map((r) => [r.id, r])), [organismesRecords]);
  // Contact written in the « Contacts » link of every created facture (required to create).
  const [contactId, setContactId] = useState("");
  // Optional filter: keep the contacts whose filter field (link, select, lookup or text) has one
  // of the listed values, e.g. the members of « 7ie Ciel ». Accents / case ignored.
  const contactFilter = useMemo(() => new Set(contactsFilterValue === ALL_CONTACTS ? []
    // The whole value too, for a choice whose name contains a comma.
    : [contactsFilterValue, ...String(contactsFilterValue || "").split(",")].map(normKey).filter(Boolean)),
    [contactsFilterValue]);
  const contactOptions = useMemo(() => (contactsRecords || [])
    .filter((rec) => !contactsFilterField || contactFilter.size === 0
      || cellNames(rec, contactsFilterField).some((n) => contactFilter.has(normKey(n))))
    .map((rec) => ({ id: rec.id, name: String(rec.name || "").trim() }))
    // Alphabetical (accents / case ignored, numbers in natural order); unnamed contacts last.
    .sort((a, b) => (!a.name - !b.name) || a.name.localeCompare(b.name, "fr", { sensitivity: "base", numeric: true }))
    .map((c) => ({ ...c, name: c.name || "(sans nom)" })), [contactsRecords, contactsFilterField, contactFilter]);
  const contactMissing = !contactOptions.some((c) => c.id === contactId);
  const comptes = useComptes(comptesTable, comptesNumeroField, null);

  // Display filter only (year / month of the factures' États, 0 = all): creation ignores it.
  const [filter, setFilter] = useState({ year: 0, month: 0 });
  const [expanded, setExpanded] = useState(() => new Set());
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [showCreate, setShowCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const compteId = useMemo(() => compteIdByCode(comptes, compteAyant), [comptes, compteAyant]);
  // code_canal → numero_compte overrides; a canal whose code is not listed uses compteAyant.
  const comptesParCode = useMemo(() => parseComptesParCode(comptesParCodeJson), [comptesParCodeJson]);
  const compteIdByCanalCode = useMemo(() => new Map(
    comptesParCode.map(({ code, numero }) => [code, compteIdByCode(comptes, numero)]),
  ), [comptesParCode, comptes]);

  const canalById = useMemo(() => new Map((canauxRecords || []).map((rec) => {
    const code = canalCodeField ? str(rec, canalCodeField).trim() : "";
    return [rec.id, {
      name: rec.name,
      code: compteIdByCanalCode.has(code) ? code : null,
      producteurs: canauxProducteurField ? cellNames(rec, canauxProducteurField) : [],
    }];
  })), [canauxRecords, canalCodeField, compteIdByCanalCode, canauxProducteurField]);

  // PDF client: the canaux' producteur. One whose name contains the priority keyword (e.g.
  // « 7ième Ciel », also « 7ième Ciel/117 ») wins for the whole facture, else the default (117).
  const orgRecByName = useMemo(() => new Map((organismesRecords || []).map((r) => [normKey(r.name), r])), [organismesRecords]);
  const clientOf = (canalIds) => {
    const motCle = normKey(clientPrioritaireMotCle);
    const prioritaire = !!motCle && canalIds.some((id) =>
      (canalById.get(id)?.producteurs || []).some((n) => normKey(n).includes(motCle)));
    const nom = String((prioritaire ? clientPrioritaire : clientDefaut) || "").trim();
    if (!nom) return null;
    const rec = orgRecByName.get(normKey(nom));
    return { nom: rec ? rec.name : nom, adresse: rec ? str(rec, orgAdresseField).trim() : "" };
  };
  const ayants = useMemo(() => ayantsByCanal(ayantsRecords, cfg), [ayantsRecords, cfg]);
  const orgByFactureId = useMemo(
    () => new Map((facturesRecords || []).map((rec) => [rec.id, firstLinkedId(rec, facturesOrganismeField)])),
    [facturesRecords, facturesOrganismeField],
  );
  const etatById = useMemo(() => new Map((etatsRecords || []).map((rec) => [rec.id, rec])), [etatsRecords]);

  // Dépense lines of each facture.
  const linesByFacture = useMemo(() => {
    const m = new Map();
    for (const rec of depensesRecords || []) {
      for (const fid of linkedIds(rec, depensesFactureLinkField)) {
        if (!m.has(fid)) m.set(fid, []);
        m.get(fid).push(rec);
      }
    }
    return m;
  }, [depensesRecords, depensesFactureLinkField]);

  // États linked to each facture (État « Factures » field), for the line details.
  const etatsByFacture = useMemo(() => {
    const m = new Map();
    for (const rec of etatsRecords || []) {
      for (const fid of linkedIds(rec, etatsFacturesLinkField)) {
        if (!m.has(fid)) m.set(fid, []);
        m.get(fid).push(rec);
      }
    }
    return m;
  }, [etatsRecords, etatsFacturesLinkField]);

  // Ayant-droit factures: those linked from an État de compte, plus the older "AD-…" ones.
  const allRows = useMemo(() => {
    return (facturesRecords || [])
      .filter((rec) => etatsByFacture.has(rec.id) || str(rec, facturesNumeroField).startsWith("AD-"))
      .map((rec) => {
        const lines = linesByFacture.get(rec.id) || [];
        const statut = str(rec, facturesStatutField);
        const total = facturesTotalField ? num(rec, facturesTotalField) : lines.reduce((s, l) => s + num(l, depensesMontantField), 0);
        const numero = str(rec, facturesNumeroField);
        const etatDates = (etatsByFacture.get(rec.id) || []).map((e) => etatDate(e, cfg)).filter(Boolean);
        return {
          rec,
          numero,
          orgId: firstLinkedId(rec, facturesOrganismeField),
          organisme: str(rec, facturesOrganismeField),
          date: str(rec, facturesDateField),
          lines,
          canalIds: [...new Set(lines.flatMap((l) => linkedIds(l, depensesCanalLinkField)))],
          etatMonths: new Set(etatDates.map((d) => d.slice(0, 7))),
          // Period covered = the months of its États (older factures: the end of their number).
          periodLabel: periodLabelOf(etatDates) || numero.split(" - ").pop(),
          periodKey: periodKeyOf(etatDates),
          total,
          statut,
          // Everything comes from Statut: created → Facturé (PDF) → Payée.
          paye: !!statutPayeValue && statut === statutPayeValue,
          facture: !!statut && statut !== statutCreeValue,
          hasPdf: !!facturesAttachmentField && (rec.getCellValue(facturesAttachmentField) || []).length > 0,
        };
      })
      // Newest first.
      .sort((a, b) => b.date.localeCompare(a.date) || a.organisme.localeCompare(b.organisme, "fr"));
  }, [cfg, facturesRecords, etatsByFacture, linesByFacture, facturesNumeroField, facturesStatutField, statutPayeValue,
    facturesTotalField, facturesOrganismeField, facturesDateField, facturesAttachmentField,
    depensesMontantField, depensesCanalLinkField, statutCreeValue]);

  const filterYears = useMemo(() => [...new Set(allRows.flatMap((r) => [...r.etatMonths].map((m) => Number(m.slice(0, 4)))))]
    .sort((a, b) => b - a), [allRows]);
  const rows = useMemo(() => allRows.filter((r) => {
    if (!filter.year && !filter.month) return true;
    return [...r.etatMonths].some((m) =>
      (!filter.year || Number(m.slice(0, 4)) === filter.year) && (!filter.month || Number(m.slice(5, 7)) === filter.month));
  }), [allRows, filter]);

  // Complete the Numéro de facture of the factures just created ("… - Org - 2026-H1") once
  // Airtable has given them their autonumber. Also fixes any left pending by a closed tab.
  // One attempt per facture and session (an error is shown, not retried in a loop).
  const completing = useRef(new Set());
  useEffect(() => {
    const updates = (facturesRecords || [])
      .filter((rec) => !completing.current.has(rec.id))
      .map((rec) => ({ rec, numero: str(rec, facturesNumeroField), no: str(rec, facturesNoField).trim() }))
      .filter((x) => x.no && isPendingNumero(x.numero))
      .map(({ rec, numero, no }) => ({ id: rec.id, fields: { [facturesNumeroField.id]: completeNumero(numero, no) } }));
    if (!updates.length) return;
    if (typeof facturesTable.hasPermissionToUpdateRecords === "function" && !facturesTable.hasPermissionToUpdateRecords(updates)) return;
    updates.forEach((u) => completing.current.add(u.id));
    (async () => {
      try {
        for (let j = 0; j < updates.length; j += 50) await facturesTable.updateRecordsAsync(updates.slice(j, j + 50));
      } catch (e) {
        setMsg({ ok: false, text: `Numéro de facture non complété : ${e.message}` });
      }
    })();
  }, [facturesRecords, facturesTable, facturesNumeroField, facturesNoField]);

  const totals = useMemo(() => {
    const du = rows.reduce((s, r) => s + r.total, 0);
    const impaye = rows.reduce((s, r) => s + (r.paye ? 0 : r.total), 0);
    return { du, impaye, paye: du - impaye };
  }, [rows]);

  const calc = useMemo(() => (!showCreate ? null : buildCandidates({
    cfg, etatsRecords, ayants, canalById, orgByFactureId,
  })), [showCreate, cfg, etatsRecords, ayants, canalById, orgByFactureId]);

  const createWarnings = useMemo(() => {
    const w = [];
    if (!compteId) w.push(`Compte ${compteAyant} introuvable dans la table Comptes : les lignes seront créées sans compte.`);
    if (cfg.depensesTaxesField) {
      const names = new Set((cfg.depensesTaxesField.config?.options?.choices || []).map((c) => c.name));
      const absent = [cfg.taxesTpsTvqValue, cfg.taxesTpsValue, cfg.taxesAucuneValue].map((v) => (v || "").trim()).filter((v) => v && !names.has(v));
      if (absent.length) w.push(`Taxes applicables : choix introuvable(s) ${absent.map((v) => `« ${v} »`).join(", ")}, ces lignes resteront sans taxes.`);
    }
    if (comptesParCode.error) w.push(`Comptes par code canal : JSON invalide (${comptesParCode.error}).`);
    for (const { code, numero } of comptesParCode) {
      if (!compteIdByCanalCode.get(code)) w.push(`Compte ${numero} (code canal ${code}) introuvable dans la table Comptes : ces lignes utiliseront le compte ${compteAyant}.`);
    }
    return w;
  }, [cfg, compteId, compteAyant, comptesParCode, compteIdByCanalCode]);

  // Tax numbers of an Organisme (its record) and the « Taxes applicables » choice they give.
  const taxNumbers = (orgId) => {
    const org = orgRecById.get(orgId);
    return { noTps: str(org, orgTpsField).trim(), noTvq: str(org, orgTvqField).trim() };
  };
  const taxesOf = (orgId) => {
    const { noTps, noTvq } = taxNumbers(orgId);
    return taxesChoice(cfg, noTps, noTvq);
  };

  const createInvoices = async (selected) => {
    if (contactMissing) { setMsg({ ok: false, text: "Choisissez un contact avant de créer les factures." }); return; }
    setBusy(true);
    setMsg(null);
    try {
      const date = todayIso();
      let nLines = 0;
      for (let i = 0; i < selected.length; i += 50) {
        const chunk = selected.slice(i, i + 50);
        const ids = await facturesTable.createRecordsAsync(chunk.map((candidate) => ({
          fields: factureFields({ cfg, numero: invoiceNumero(periodKeyOf(candidate.lines.map((l) => l.etatDate)), candidate.nom), candidate, date, contactId }),
        })));
        const lignes = chunk.flatMap((candidate, k) => candidate.lines.map((line) => ({
          fields: ligneFields({
            cfg, candidate, line, factureId: ids[k], date,
            compteId: (line.code && compteIdByCanalCode.get(line.code)) || compteId,
            taxes: taxesOf(candidate.orgId),
          }),
        })));
        for (let j = 0; j < lignes.length; j += 50) {
          await depensesTable.createRecordsAsync(lignes.slice(j, j + 50));
        }
        nLines += lignes.length;
        // Mark the États as invoiced: add the new factures to their « Factures » links.
        const add = new Map();
        chunk.forEach((candidate, k) => candidate.lines.forEach((line) => {
          if (!add.has(line.etatId)) add.set(line.etatId, []);
          add.get(line.etatId).push(ids[k]);
        }));
        const updates = [...add.entries()].map(([etatId, fids]) => {
          const existing = linkedIds(etatById.get(etatId), etatsFacturesLinkField);
          return { id: etatId, fields: { [etatsFacturesLinkField.id]: [...new Set([...existing, ...fids])].map((id) => ({ id })) } };
        });
        for (let j = 0; j < updates.length; j += 50) {
          await etatsTable.updateRecordsAsync(updates.slice(j, j + 50));
        }
      }
      setShowCreate(false);
      setMsg({ ok: true, text: `${selected.length} facture(s) créée(s), ${nLines} ligne(s) de dépenses.` });
    } catch (e) {
      setMsg({ ok: false, text: `Erreur à la création : ${e.message}` });
    } finally {
      setBusy(false);
    }
  };

  // PDF data of a facture row, from its Dépense lines.
  const pdfData = (row) => {
    const etats = etatsByFacture.get(row.rec.id) || [];
    const lines = row.lines.map((l) => {
      const canalId = linkedIds(l, depensesCanalLinkField)[0];
      const etat = etats.find((e) => linkedIds(e, etatsCanalLinkField).includes(canalId));
      const a = (ayants.get(canalId) || []).find((x) => x.orgId === row.orgId);
      return {
        canalName: canalById.get(canalId)?.name || str(l, depensesCanalLinkField),
        etatDate: etat ? etatDate(etat, cfg) : "",
        part: a ? a.part : null,
        montant: num(l, depensesMontantField),
        // Taxes are already computed on each Dépense line: summed, never recomputed.
        tps: depensesTpsField ? num(l, depensesTpsField) : 0,
        tvq: depensesTvqField ? num(l, depensesTvqField) : 0,
      };
    }).sort((a, b) => a.canalName.localeCompare(b.canalName, "fr"));
    const org = orgRecById.get(row.orgId);
    const sousTotal = round2(lines.reduce((s, l) => s + l.montant, 0));
    const tps = round2(lines.reduce((s, l) => s + l.tps, 0));
    const tvq = round2(lines.reduce((s, l) => s + l.tvq, 0));
    return {
      numero: row.numero,
      date: row.date || todayIso(),
      periodLabel: row.periodLabel,
      organisme: row.organisme,
      client: clientOf(row.canalIds),
      adresse: str(row.rec, facturesAdresseField).trim() || str(org, orgAdresseField).trim(),
      lines,
      sousTotal, tps, tvq,
      total: round2(sousTotal + tps + tvq),
      ...taxNumbers(row.orgId),
      banque: {
        institution: str(org, orgInstitutionField).trim(),
        transit: str(org, orgTransitField).trim(),
        compte: str(org, orgCompteField).trim(),
      },
    };
  };
  // File name = the Numéro de facture, e.g. "1234 - Artiste Inc. - 2026-H1.pdf".
  const pdfName = (row) => `${safeFileName(row.numero || `Facture ${row.organisme} ${row.periodKey}`)}.pdf`;

  // Facturé: only moves forward from the creation status (never downgrades a paid one).
  const markFactured = async (list) => {
    if (!facturesStatutField || !statutFactureValue) return;
    const updates = list
      .filter((r) => !r.statut || r.statut === statutCreeValue)
      .map((r) => ({ id: r.rec.id, fields: { [facturesStatutField.id]: { name: statutFactureValue } } }));
    for (let j = 0; j < updates.length; j += 50) await facturesTable.updateRecordsAsync(updates.slice(j, j + 50));
  };

  // One facture → its PDF; several → one ZIP of PDFs (browsers block a burst of downloads).
  const downloadPdfs = async (list) => {
    if (!list.length) return;
    setBusy(true);
    setMsg(null);
    try {
      if (list.length === 1) {
        const blob = await pdf(<InvoicePdf data={pdfData(list[0])} />).toBlob();
        downloadBlob(blob, pdfName(list[0]));
      } else {
        const { default: JSZip } = await import("jszip");
        const zip = new JSZip();
        const used = new Set();
        for (const row of list) {
          let name = pdfName(row);
          for (let i = 2; used.has(name); i++) name = pdfName(row).replace(/\.pdf$/, `_${i}.pdf`);
          used.add(name);
          zip.file(name, await pdf(<InvoicePdf data={pdfData(row)} />).toBlob());
        }
        downloadBlob(await zip.generateAsync({ type: "blob" }), `Factures_ayants-droits_${todayIso()}.zip`);
      }
      await markFactured(list);
      setSelectedIds(new Set());
      if (list.length > 1) setMsg({ ok: true, text: `${list.length} PDF générés (fichier ZIP).` });
    } catch (e) {
      setMsg({ ok: false, text: `Erreur PDF : ${e.message}` });
    } finally {
      setBusy(false);
    }
  };

  const toggleIn = (set, setter, id) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id); else next.add(id);
    setter(next);
  };
  const selectedRows = rows.filter((r) => selectedIds.has(r.rec.id));
  const allChecked = rows.length > 0 && selectedRows.length === rows.length;

  return (
    <div className="p-4 sm:p-6 min-h-screen bg-gray-gray50 dark:bg-gray-gray800 text-gray-gray700 dark:text-gray-gray100">
      <div className="flex items-center justify-between gap-4 flex-wrap mb-4">
        <h1 className="text-3xl font-display font-bold">Paiements aux ayants-droits</h1>
        <div className="flex gap-2 items-center justify-end ml-auto">
          <div className="relative w-64 shrink-0">
            <select
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              className="w-full appearance-none bg-white dark:bg-gray-gray700 border border-gray-gray200
                         dark:border-gray-gray600 rounded px-3 py-1.5 pr-8 text-base
                         text-gray-gray700 dark:text-gray-gray100 truncate"
            >
              <option value="">Choisir un contact…</option>
              {contactOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <svg className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-gray-gray500" viewBox="0 0 20 20" fill="currentColor">
              <path d="M5.5 7.5l4.5 4.5 4.5-4.5z" />
            </svg>
          </div>
          <button
            className="px-3 py-1.5 text-base rounded border border-gray-gray200 dark:border-gray-gray600 bg-white dark:bg-gray-gray700 disabled:opacity-50"
            onClick={() => downloadPdfs(selectedRows)}
            disabled={busy || selectedRows.length === 0}
          >
            Générer les PDF{selectedRows.length ? ` (${selectedRows.length})` : ""}
          </button>
          <button
            className="px-3 py-1.5 text-base rounded bg-blue-blue text-white disabled:opacity-50"
            onClick={() => { setMsg(null); setShowCreate(true); }}
            disabled={busy || contactMissing}
            title={contactMissing ? "Choisissez un contact" : undefined}
          >
            Créer les factures…
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 flex-wrap mb-4">
        <ListFilter value={filter} years={filterYears} onChange={(v) => { setFilter(v); setSelectedIds(new Set()); }} />
        <div className="flex gap-5 flex-wrap">
          <Total label="Total dû" value={totals.du} />
          <Total label="Total impayé" value={totals.impaye} />
          <Total label="Total payé" value={totals.paye} />
        </div>
      </div>

      {msg && (
        <div className={`mb-4 text-base p-2 rounded ${msg.ok ? "bg-green-greenLight2 text-green-greenDark1" : "bg-red-redLight2 text-red-redDark1"}`}>
          {msg.text}
        </div>
      )}

      <div className="bg-white dark:bg-gray-gray700 rounded-lg shadow-sm overflow-x-auto">
        <table className="w-full text-base">
          <thead>
            <tr className="bg-gray-gray700 text-white dark:bg-gray-gray900 text-left">
              <th className="p-2 w-8">
                <input
                  type="checkbox"
                  checked={allChecked}
                  disabled={rows.length === 0}
                  onChange={() => setSelectedIds(allChecked ? new Set() : new Set(rows.map((r) => r.rec.id)))}
                />
              </th>
              <th className="p-2 w-6" />
              <th className="p-2">Période</th>
              <th className="p-2">Ayant-droit</th>
              <th className="p-2 text-right">Montant</th>
              <th className="p-2">Statut</th>
              <th className="p-2">No facture</th>
              <th className="p-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={8} className="p-6 text-center text-gray-gray400">Aucune facture d&apos;ayant-droit{filter.year || filter.month ? " pour ce filtre" : ""}.</td></tr>
            )}
            {rows.map((r) => {
              const isOpen = expanded.has(r.rec.id);
              const etats = etatsByFacture.get(r.rec.id) || [];
              return (
                <Fragment key={r.rec.id}>
                  <tr
                    className={`border-t border-gray-gray100 dark:border-gray-gray600 cursor-pointer ${r.paye ? "bg-green-greenLight3 dark:bg-green-greenDark1/20" : ""}`}
                    onClick={() => toggleIn(expanded, setExpanded, r.rec.id)}
                  >
                    <td className="p-2" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selectedIds.has(r.rec.id)} onChange={() => toggleIn(selectedIds, setSelectedIds, r.rec.id)} />
                    </td>
                    <td className="p-2 text-gray-gray400">{isOpen ? "▾" : "▸"}</td>
                    <td className="p-2 whitespace-nowrap">{r.periodLabel}</td>
                    <td className="p-2 font-medium">{r.organisme || "—"}</td>
                    <td className="p-2 text-right whitespace-nowrap font-semibold">{fmtCurrency(r.total)}</td>
                    <td className="p-2">
                      <div className="flex flex-col gap-1 items-start">
                        <Tag color={r.paye ? "green" : "orange"}>{r.paye ? "Payé" : "Non payé"}</Tag>
                        <Tag color={r.facture ? "green" : "orange"}>{r.facture ? "Facturé" : "Non facturé"}</Tag>
                      </div>
                    </td>
                    <td className="p-2 text-sm whitespace-nowrap">{r.numero}{r.hasPdf ? " 📎" : ""}</td>
                    <td className="p-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <button className="text-blue-blue hover:underline" onClick={() => expandRecord(r.rec)}>Détails</button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="bg-gray-gray50 dark:bg-gray-gray800">
                      <td colSpan={2} />
                      <td colSpan={6} className="p-2">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="text-left text-gray-gray500 dark:text-gray-gray300">
                              <th className="p-1">Canal</th>
                              <th className="p-1">État de compte</th>
                              <th className="p-1">Compte</th>
                              <th className="p-1 text-right">Part</th>
                              <th className="p-1 text-right">Montant</th>
                              <th className="p-1" />
                            </tr>
                          </thead>
                          <tbody>
                            {r.lines.map((l) => {
                              const canalId = linkedIds(l, depensesCanalLinkField)[0];
                              const etat = etats.find((e) => linkedIds(e, etatsCanalLinkField).includes(canalId));
                              const a = (ayants.get(canalId) || []).find((x) => x.orgId === r.orgId);
                              return (
                                <tr key={l.id} className="border-t border-gray-gray100 dark:border-gray-gray600">
                                  <td className="p-1">{canalById.get(canalId)?.name || str(l, depensesCanalLinkField)}</td>
                                  <td className="p-1">
                                    {etat ? (
                                      <button className="text-blue-blue hover:underline" onClick={() => expandRecord(etat)}>
                                        {etatDate(etat, cfg)}
                                      </button>
                                    ) : "—"}
                                  </td>
                                  <td className="p-1">{str(l, depensesCategorieField)}</td>
                                  <td className="p-1 text-right">{a ? fmtPct(a.part) : ""}</td>
                                  <td className="p-1 text-right font-semibold">{fmtCurrency(num(l, depensesMontantField))}</td>
                                  <td className="p-1 text-right">
                                    <button className="text-blue-blue hover:underline" onClick={() => expandRecord(l)}>Ouvrir</button>
                                  </td>
                                </tr>
                              );
                            })}
                            {r.lines.length === 0 && (
                              <tr><td colSpan={6} className="p-1 text-gray-gray400">Aucune ligne de dépense liée.</td></tr>
                            )}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {showCreate && calc && (
        <CreateModal
          candidates={calc.candidates}
          unlinked={calc.unlinked}
          warnings={createWarnings}
          onCancel={() => setShowCreate(false)}
          onCreate={createInvoices}
          busy={busy}
        />
      )}
    </div>
  );
}

function App() {
  const valuesRef = useRef({});
  const [tableIds, setTableIds] = useState("");
  // Re-evaluated when a table selection changes, so its field pickers follow it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const getProps = useCallback((b) => getCustomProperties(b, valuesRef.current), [tableIds]);
  const { customPropertyValueByKey: cfg } = useCustomProperties(getProps);
  valuesRef.current = cfg || {};
  // The contacts filter field is in the key too: its choices feed the filter value dropdown.
  const ids = [...TABLE_KEYS, "contactsFilterField"].map((k) => cfg?.[k]?.id || "").join(",");
  useEffect(() => { if (ids !== tableIds) setTableIds(ids); }, [ids, tableIds]);
  const missing = REQUIRED.filter(([k]) => !cfg[k]).map(([, label]) => label);
  if (missing.length) return <ConfigPrompt missing={missing} />;
  return <RightsApp cfg={cfg} />;
}

initializeBlock({ interface: () => <App /> });
