import { FieldType } from "@airtable/blocks/interface/models";

// Airtable select color names → pill colors.
export const AIRTABLE_COLORS = {
  blueBright: { bg: "#2d7ff9", text: "#fff" },
  blueLight1: { bg: "#9cc7ff", text: "#333" },
  blueLight2: { bg: "#cfdfff", text: "#333" },
  cyanBright: { bg: "#18bfff", text: "#fff" },
  cyanLight1: { bg: "#77d1f3", text: "#333" },
  cyanLight2: { bg: "#d0f0fd", text: "#333" },
  tealBright: { bg: "#20d9d2", text: "#fff" },
  tealLight1: { bg: "#72ddc3", text: "#333" },
  tealLight2: { bg: "#c2f5e9", text: "#333" },
  greenBright: { bg: "#20c933", text: "#fff" },
  greenLight1: { bg: "#93e088", text: "#333" },
  greenLight2: { bg: "#d1f7c4", text: "#333" },
  yellowBright: { bg: "#fcb400", text: "#333" },
  yellowLight1: { bg: "#ffd66e", text: "#333" },
  yellowLight2: { bg: "#ffeab6", text: "#333" },
  orangeBright: { bg: "#ff6f2c", text: "#fff" },
  orangeLight1: { bg: "#ffaa57", text: "#333" },
  orangeLight2: { bg: "#fee2d5", text: "#333" },
  redBright: { bg: "#f82b60", text: "#fff" },
  redLight1: { bg: "#ff9eb7", text: "#333" },
  redLight2: { bg: "#ffdce5", text: "#333" },
  pinkBright: { bg: "#ff08c2", text: "#fff" },
  pinkLight1: { bg: "#f99de2", text: "#333" },
  pinkLight2: { bg: "#ffdaf6", text: "#333" },
  purpleBright: { bg: "#8b46ff", text: "#fff" },
  purpleLight1: { bg: "#cdb0ff", text: "#333" },
  purpleLight2: { bg: "#ede2fe", text: "#333" },
  grayBright: { bg: "#666666", text: "#fff" },
  grayLight1: { bg: "#cccccc", text: "#333" },
  grayLight2: { bg: "#eeeeee", text: "#333" },
  gray: { bg: "#aaaaaa", text: "#fff" },
};

// Field types whose value is computed by Airtable (never editable).
export const COMPUTED_TYPES = new Set([
  FieldType.FORMULA,
  FieldType.MULTIPLE_LOOKUP_VALUES,
  FieldType.ROLLUP,
  FieldType.COUNT,
  FieldType.AUTO_NUMBER,
  FieldType.CREATED_TIME,
  FieldType.LAST_MODIFIED_TIME,
  FieldType.CREATED_BY,
  FieldType.LAST_MODIFIED_BY,
  FieldType.BUTTON,
]);

export function getFieldChoices(field, base) {
  if (!field) return null;
  try {
    const { type, options } = field.config;
    if (type === FieldType.SINGLE_SELECT || type === FieldType.MULTIPLE_SELECTS) {
      return options?.choices || null;
    }
    if (type === FieldType.MULTIPLE_LOOKUP_VALUES) {
      const direct = options?.result?.options?.choices;
      if (direct) return direct;
      if (base && options?.recordLinkFieldId && options?.fieldIdInLinkedTable) {
        for (const table of base.tables) {
          const linkField = table.fields?.find((f) => f.id === options.recordLinkFieldId);
          const linkedTableId = linkField?.config?.options?.linkedTableId;
          if (linkedTableId) {
            const linkedTable = base.tables.find((t) => t.id === linkedTableId);
            const sourceField = linkedTable?.fields?.find((f) => f.id === options.fieldIdInLinkedTable);
            const choices = sourceField?.config?.options?.choices;
            if (choices) return choices;
          }
        }
      }
    }
  } catch {
    /* field config unavailable */
  }
  return null;
}

// { text, color } of a select-like cell (single select or lookup of one).
export function getColSelect(record, field, base) {
  if (!field || !record) return { text: "", color: null };
  const raw = record.getCellValue(field);
  if (raw && typeof raw === "object" && !Array.isArray(raw) && raw.name) {
    return { text: raw.name, color: raw.color || null };
  }
  if (Array.isArray(raw) && raw.length > 0 && raw[0]?.name) {
    return { text: raw[0].name, color: raw[0].color || null };
  }
  const text = record.getCellValueAsString(field);
  if (text) {
    const match = (getFieldChoices(field, base) || []).find((c) => c.name === text);
    if (match?.color) return { text, color: match.color };
  }
  return { text, color: null };
}

export const cellText = (record, field) => (record && field ? record.getCellValueAsString(field) || "" : "");

export function cellNumber(record, field) {
  if (!record || !field) return null;
  let v = record.getCellValue(field);
  if (Array.isArray(v)) v = v[0];
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return isNaN(n) ? null : n;
}

// ISO date (YYYY-MM-DD) of a date, formula or lookup cell. Reads the string directly
// (no new Date) to avoid the UTC → local off-by-one shift.
export function cellIsoDate(record, field) {
  if (!record || !field) return "";
  let v = record.getCellValue(field);
  if (Array.isArray(v)) v = v.find((x) => x) ?? null;
  if (v && typeof v === "object" && "value" in v) v = v.value;
  if (!v) return "";
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

export const fmtCurrency = (v) =>
  v == null || (typeof v === "number" && isNaN(v))
    ? "—"
    : Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " $";

export function getTodayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ISO date + n months (day clamped), string math only.
export function addMonthsISO(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(ny, nm, 0).getDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export const normalize = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export const linkedIds = (rec, field) => {
  if (!rec || !field) return [];
  const v = rec.getCellValue(field);
  return Array.isArray(v) ? v.map((l) => l.id) : [];
};
