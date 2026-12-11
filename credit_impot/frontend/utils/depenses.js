import { useMemo, useRef } from "react";
import { useRecords } from "@airtable/blocks/interface/ui";
import { cellIsoDate, cellNumber, cellText, linkedIds, normalize } from "./helpers";

// ─── Compte patterns ─────────────────────────────────────────────────────────
// A pattern is a compact list of compte numbers separated by commas / spaces:
//   "5200"       one compte
//   "5200-5299"  inclusive range
//   "52xx"       x = any digit
//   "!5250"      exclusion (any of the forms above, prefixed by "!")
// A code matches when it matches at least one inclusion and no exclusion.
export function compilePattern(raw) {
  const include = [];
  const exclude = [];
  for (const token of String(raw || "").toLowerCase().split(/[,;\s]+/).filter(Boolean)) {
    const neg = token.startsWith("!");
    const p = neg ? token.slice(1) : token;
    let test = null;
    const range = p.match(/^(\d+)-(\d+)$/);
    if (range) {
      const lo = Number(range[1]);
      const hi = Number(range[2]);
      test = (code) => code >= lo && code <= hi;
    } else if (/^[\dx]+$/.test(p)) {
      const re = new RegExp(`^${p.replace(/x/g, "\\d")}$`);
      test = (code) => re.test(String(code));
    }
    if (test) (neg ? exclude : include).push(test);
  }
  return (code) => code != null && include.some((t) => t(code)) && !exclude.some((t) => t(code));
}

// Parse the "Filtres de dépenses" JSON. Two compact shapes:
//   {"Main-d'œuvre":"5100-5199","Autres":"52xx, !5250"}              → same categories for every type
//   {"Spectacle":{"MO":"51xx"},"Album|EP|Single":{...},"*":{...}}       → per type; key = part(s) of the
//      type name separated by "|" (accents / case ignored), "*" = default; first matching key wins.
// Returns { configured, error, groups: [{ matchers: string[] | null, categories: [{ name, test }] }] }.
export function parseDepenseRules(json) {
  const text = String(json || "").trim();
  if (!text) return { configured: false, error: null, groups: [] };
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    return { configured: false, error: `JSON invalide : ${e.message}`, groups: [] };
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { configured: false, error: "Le JSON doit être un objet { … }.", groups: [] };
  }
  const toCategories = (o) =>
    Object.entries(o)
      .filter(([, v]) => typeof v === "string")
      .map(([name, v]) => ({ name, test: compilePattern(v) }));

  const entries = Object.entries(obj);
  const isPerType = entries.some(([, v]) => v && typeof v === "object");
  if (!isPerType) return { configured: true, error: null, groups: [{ matchers: null, categories: toCategories(obj) }] };

  const groups = entries
    .filter(([, v]) => v && typeof v === "object" && !Array.isArray(v))
    .map(([key, v]) => ({
      matchers: key.trim() === "*" ? null : key.split("|").map(normalize).map((s) => s.trim()).filter(Boolean),
      categories: toCategories(v),
    }));
  return { configured: true, error: null, groups };
}

export function categoriesForType(rules, type) {
  const t = normalize(type);
  const specific = rules.groups.find((g) => g.matchers && g.matchers.some((m) => t.includes(m)));
  if (specific) return specific.categories;
  const fallback = rules.groups.find((g) => !g.matchers);
  return fallback ? fallback.categories : [];
}

// ─── Comptes ─────────────────────────────────────────────────────────────────

// Compte numero from the configured field, else the first number in its name.
export function getCompteCode(rec, numeroField) {
  const n = cellNumber(rec, numeroField);
  if (n != null) return Math.trunc(n);
  const m = String(rec.name || "").match(/(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

// Map compte id → { name, code }. The interface search bar also filters useRecords, so
// every compte seen so far is kept (a search can hide comptes but never lose them).
export function useComptesById(comptesTable, numeroField) {
  const records = useRecords(comptesTable);
  const seenRef = useRef(new Map());
  return useMemo(() => {
    const seen = seenRef.current;
    for (const rec of records || []) {
      const code = getCompteCode(rec, numeroField);
      if (code == null && seen.has(rec.id)) continue;
      seen.set(rec.id, { id: rec.id, name: rec.name, code });
    }
    return new Map(seen);
  }, [records, numeroField]);
}

// ─── Dépenses of a canal ─────────────────────────────────────────────────────

// Every dépense linked to the canal (no date filter), kept when its compte falls in one
// of the type's categories. Not configured → every dépense of the canal, category "—".
// Returns { lignes, categories: [{ name, total, comptes: [{ name, code, total, lignes }] }], total, horsFiltre }.
// Lines are sorted by date (undated last); comptes by code within a category.
export function getCanalDepenses({ canalId, type, records, cfg, comptesById, rules }) {
  const categories = rules.configured ? categoriesForType(rules, type) : null;
  const lignes = [];
  let horsFiltre = 0;
  for (const rec of records || []) {
    if (!linkedIds(rec, cfg.depCanalField).includes(canalId)) continue;
    const compteId = linkedIds(rec, cfg.depCompteField)[0];
    const compte = compteId ? comptesById.get(compteId) : null;
    const code = compte?.code ?? null;
    let categorie = "—";
    if (categories) {
      const cat = categories.find((c) => c.test(code));
      if (!cat) {
        horsFiltre += 1;
        continue;
      }
      categorie = cat.name;
    }
    lignes.push({
      id: rec.id,
      record: rec,
      date: cellIsoDate(rec, cfg.depDateField),
      compte: compte?.name || cellText(rec, cfg.depCompteField) || "(sans compte)",
      code,
      fournisseur: cellText(rec, cfg.depFournisseurField),
      notes: cellText(rec, cfg.depNotesField),
      montant: cellNumber(rec, cfg.depMontantField) || 0,
      categorie,
    });
  }
  lignes.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || (a.code ?? 1e9) - (b.code ?? 1e9));

  const catOrder = categories ? categories.map((c) => c.name) : ["—"];
  const byCat = new Map(catOrder.map((n) => [n, { name: n, total: 0, comptes: new Map() }]));
  for (const l of lignes) {
    const cat = byCat.get(l.categorie);
    cat.total += l.montant;
    const key = l.compte;
    const c = cat.comptes.get(key) || { name: l.compte, code: l.code, total: 0, lignes: [] };
    c.total += l.montant;
    c.lignes.push(l);
    cat.comptes.set(key, c);
  }
  const cats = Array.from(byCat.values())
    .filter((c) => c.comptes.size > 0)
    .map((c) => ({
      ...c,
      comptes: Array.from(c.comptes.values()).sort((a, b) => (a.code ?? 1e9) - (b.code ?? 1e9) || a.name.localeCompare(b.name)),
    }));
  return { lignes, categories: cats, total: lignes.reduce((s, l) => s + l.montant, 0), horsFiltre };
}
