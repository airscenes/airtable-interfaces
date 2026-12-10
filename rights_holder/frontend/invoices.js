// Ayant-droit invoices built from the États de compte (closed periods). Pure
// functions: no Airtable writes here.
//
// Each État with a positive solde (Solde soumis), whatever its date, owes every payable
// ayant-droit of its canal: solde × part / sum of the payable parts (= the report's
// Total dû). One facture per Organisme for the États ticked at creation, one Dépense line per État (compte
// compteAyant, e.g. 5201, unless the canal's code_canal is a key of comptesParCodeJson,
// e.g. {"-SD":"5202"}). The facture is linked to its États
// (État « Factures » field): an État is invoiced for an Organisme once one of its
// linked factures belongs to that Organisme.
import { linkedIds, parseIsoParts, isoFromParts, MONTHS_FR } from "./canalPeriod";

// comptesParCodeJson: {"code_canal": "numero_compte", …}, e.g. {"-SD":"5202","-QC":"5203"}.
// Returns [{ code, numero }] (codes trimmed); on invalid JSON, [] with an `error` property.
export function parseComptesParCode(raw) {
  const text = String(raw || "").trim();
  if (!text) return [];
  try {
    const obj = JSON.parse(text);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("objet attendu");
    return Object.entries(obj)
      .map(([code, numero]) => ({ code: code.trim(), numero: String(numero ?? "").trim() }))
      .filter((e) => e.code && e.numero);
  } catch (e) {
    return Object.assign([], { error: e.message });
  }
}

export const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

// Period of a facture, from the dates of its États: "2026-10" (one month) or
// "2026-09 à 2026-10" (several), and its label "octobre 2026" / "septembre 2026 – octobre 2026".
const monthsOf = (dates) => [...new Set((dates || []).filter(Boolean).map((d) => d.slice(0, 7)))].sort();
const monthLabel = (ym) => `${MONTHS_FR[Number(ym.slice(5, 7)) - 1].toLowerCase()} ${ym.slice(0, 4)}`;
export function periodKeyOf(dates) {
  const m = monthsOf(dates);
  return !m.length ? "" : m.length === 1 ? m[0] : `${m[0]} à ${m[m.length - 1]}`;
}
export function periodLabelOf(dates) {
  const m = monthsOf(dates);
  return !m.length ? "" : m.length === 1 ? monthLabel(m[0]) : `${monthLabel(m[0])} – ${monthLabel(m[m.length - 1])}`;
}

// Numéro de facture = "{no} - {Organisme} - {période}", e.g. "1234 - Artiste Inc. - 2026-10",
// where {no} is the Factures autonumber. It only exists once the record is created, so the
// facture is created with PENDING_NO in its place and the number is completed afterwards.
export const PENDING_NO = "…";
export const invoiceNumero = (periodKey, nom, no = PENDING_NO) =>
  [no, String(nom || "").trim() || "Ayant-droit", periodKey].filter(Boolean).join(" - ");
export const isPendingNumero = (numero) => numero.startsWith(`${PENDING_NO} - `);
export const completeNumero = (numero, no) => `${no}${numero.slice(PENDING_NO.length)}`;

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function etatDate(rec, cfg) {
  const raw = rec.getCellValue(cfg.etatsDateField);
  return isoFromParts(parseIsoParts(raw || rec.getCellValueAsString(cfg.etatsDateField)));
}

// First linked record id of a link cell (or of a lookup through a link).
export function firstLinkedId(rec, field) {
  if (!rec || !field) return null;
  const v = rec.getCellValue(field);
  const first = Array.isArray(v) ? v[0] : null;
  return first?.id || first?.value?.id || first?.linkedRecordId || null;
}

// Ayants-droits by canal: canalId → [{ orgId, nom, part, nonPayable }].
export function ayantsByCanal(ayantsRecords, cfg) {
  const m = new Map();
  for (const rec of ayantsRecords || []) {
    const np = cfg.ayantsNonPayableField ? rec.getCellValue(cfg.ayantsNonPayableField) : null;
    const a = {
      orgId: firstLinkedId(rec, cfg.ayantsNomField),
      nom: rec.getCellValueAsString(cfg.ayantsNomField) || "(organisme manquant)",
      part: Number(rec.getCellValue(cfg.ayantsPartField)) || 0,
      nonPayable: Array.isArray(np) ? np.some((v) => !!(v && typeof v === "object" ? v.value : v)) : !!np,
    };
    for (const canalId of linkedIds(rec, cfg.ayantsCanalLinkField)) {
      if (!m.has(canalId)) m.set(canalId, []);
      m.get(canalId).push(a);
    }
  }
  return m;
}

// What each Organisme is owed from the États not yet invoiced to it (any date).
//   candidates  [{ orgId, nom, lines: [{ etatId, etatDate, canalId, canalName, code, solde, part, montant }], total }]
//   unlinked    ayants-droits whose name isn't an Organisme link (can't be invoiced)
export function buildCandidates({ cfg, etatsRecords, ayants, canalById, orgByFactureId }) {
  const byOrg = new Map();
  const unlinked = [];
  for (const etat of etatsRecords || []) {
    const date = etatDate(etat, cfg);
    const solde = Number(etat.getCellValue(cfg.etatsFermetureField)) || 0;
    if (solde <= 0.005) continue;
    const canalId = linkedIds(etat, cfg.etatsCanalLinkField)[0];
    if (!canalId) continue;
    const canal = canalById.get(canalId) || { name: "?", code: null };
    const payables = (ayants.get(canalId) || []).filter((a) => !a.nonPayable && a.part > 0);
    const payablePart = payables.reduce((s, a) => s + a.part, 0);
    if (payablePart <= 0) continue;
    const invoiced = new Set(
      linkedIds(etat, cfg.etatsFacturesLinkField).map((fid) => orgByFactureId.get(fid)).filter(Boolean),
    );
    for (const a of payables) {
      if (!a.orgId) { unlinked.push({ canalName: canal.name, nom: a.nom }); continue; }
      if (invoiced.has(a.orgId)) continue;
      const montant = round2((solde * a.part) / payablePart);
      if (montant <= 0) continue;
      if (!byOrg.has(a.orgId)) byOrg.set(a.orgId, { orgId: a.orgId, nom: a.nom, lines: [], total: 0 });
      const org = byOrg.get(a.orgId);
      org.lines.push({ etatId: etat.id, etatDate: date, canalId, canalName: canal.name, code: canal.code, solde, part: a.part, montant });
      org.total = round2(org.total + montant);
    }
  }
  const candidates = [...byOrg.values()]
    .map((o) => ({ ...o, lines: o.lines.sort((x, y) => x.etatDate.localeCompare(y.etatDate) || x.canalName.localeCompare(y.canalName, "fr")) }))
    .sort((x, y) => x.nom.localeCompare(y.nom, "fr"));
  return { candidates, unlinked };
}

// Fields of a new facture.
export function factureFields({ cfg, numero, candidate, date, contactId }) {
  const f = {};
  const set = (field, value) => { if (field && !field.isComputed) f[field.id] = value; };
  set(cfg.facturesNumeroField, numero);
  set(cfg.facturesOrganismeField, [{ id: candidate.orgId }]);
  set(cfg.facturesDateField, date);
  if (contactId) set(cfg.facturesContactsField, [{ id: contactId }]);
  if (cfg.statutCreeValue) set(cfg.facturesStatutField, { name: cfg.statutCreeValue });
  // Always "Dépenses" (an ayant-droit invoice is an expense), even if the setting is blank.
  set(cfg.facturesCategorieField, { name: (cfg.facturesCategorieValue || "").trim() || "Dépenses" });
  return f;
}

// Fields of one Dépense line of a facture (one per État).
// « Taxes applicables » choice of an ayant-droit's lines, from the tax numbers on its
// Organisme record: TPS + TVQ → "TPS/TVQ", TPS only → "TPS", none → "N/A". The line's
// TPS / TVQ formulas compute the amounts from it. null = leave the field empty (setting off,
// or the choice doesn't exist in the select).
export function taxesChoice(cfg, noTps, noTvq) {
  const field = cfg.depensesTaxesField;
  if (!field || field.isComputed) return null;
  const name = (noTps && noTvq ? cfg.taxesTpsTvqValue : noTps ? cfg.taxesTpsValue : cfg.taxesAucuneValue || "").trim();
  const choices = field.config?.options?.choices || [];
  return name && choices.some((c) => c.name === name) ? name : null;
}

export function ligneFields({ cfg, candidate, line, factureId, compteId, date, taxes }) {
  const f = {};
  const set = (field, value) => { if (field && !field.isComputed) f[field.id] = value; };
  set(cfg.depensesCanalLinkField, [{ id: line.canalId }]);
  if (compteId) set(cfg.depensesCategorieField, [{ id: compteId }]);
  set(cfg.depensesMontantField, round2(line.montant));
  set(cfg.depensesDateWriteField, date);
  set(cfg.depensesFactureLinkField, [{ id: factureId }]);
  if (taxes) set(cfg.depensesTaxesField, { name: taxes });
  set(cfg.depensesNotesField, `Ayant-droit ${candidate.nom} — état de compte du ${line.etatDate}`);
  return f;
}
