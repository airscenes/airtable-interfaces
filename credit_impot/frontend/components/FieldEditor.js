import { useEffect, useState } from "react";
import { FieldType } from "@airtable/blocks/interface/models";
import { SelectBadge, inputClass, selectClass, selectStyle } from "./ui";
import { COMPUTED_TYPES, cellIsoDate, fmtCurrency, getColSelect, getFieldChoices } from "../utils/helpers";

const NUMERIC = new Set([FieldType.NUMBER, FieldType.CURRENCY, FieldType.PERCENT]);
const TEXT = new Set([FieldType.SINGLE_LINE_TEXT, FieldType.EMAIL, FieldType.URL, FieldType.PHONE_NUMBER]);

// Read-only rendering of any cell.
function ReadOnlyValue({ record, field, base }) {
  const type = field.config.type;
  const resultType = field.config.options?.result?.type;
  if (type === FieldType.SINGLE_SELECT || resultType === FieldType.SINGLE_SELECT) {
    return <SelectBadge value={getColSelect(record, field, base)} />;
  }
  if (type === FieldType.DATE || resultType === FieldType.DATE || resultType === FieldType.DATE_TIME) {
    return <span>{cellIsoDate(record, field) || "—"}</span>;
  }
  if (type === FieldType.CURRENCY || resultType === FieldType.CURRENCY) {
    const v = record.getCellValue(field);
    const n = Array.isArray(v) ? v[0] : v;
    return <span className="tabular-nums">{n != null ? fmtCurrency(n) : "—"}</span>;
  }
  return <span className="whitespace-pre-wrap">{record.getCellValueAsString(field) || "—"}</span>;
}

// Editor picked from the field type. Text / numbers save on blur, selects / dates / checkboxes on change.
// Computed fields (formula, lookup…) and unsupported types render read-only.
export default function FieldEditor({ record, field, base, canEdit, onSave }) {
  const type = field.config.type;
  const editable = canEdit && !COMPUTED_TYPES.has(type);
  const raw = record.getCellValue(field);

  const initial = () => {
    if (NUMERIC.has(type)) return raw == null ? "" : String(type === FieldType.PERCENT ? raw * 100 : raw);
    if (TEXT.has(type) || type === FieldType.MULTILINE_TEXT) return raw || "";
    return null;
  };
  const [draft, setDraft] = useState(initial);
  // Follow external changes (another user, the record reloaded).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setDraft(initial()), [raw]);

  if (!editable) return <ReadOnlyValue record={record} field={field} base={base} />;

  if (type === FieldType.SINGLE_SELECT) {
    const choices = getFieldChoices(field, base) || [];
    return (
      <select
        value={raw?.name || ""}
        onChange={(e) => onSave(field, e.target.value ? { name: e.target.value } : null)}
        className={`${selectClass} w-full`}
        style={selectStyle}
      >
        <option value="">—</option>
        {choices.map((c) => (
          <option key={c.id} value={c.name}>
            {c.name}
          </option>
        ))}
      </select>
    );
  }
  if (type === FieldType.CHECKBOX) {
    return <input type="checkbox" checked={!!raw} onChange={(e) => onSave(field, e.target.checked)} className="w-4 h-4" />;
  }
  if (type === FieldType.DATE) {
    return (
      <input type="date" value={raw || ""} onChange={(e) => onSave(field, e.target.value || null)} className={`${inputClass} w-full`} />
    );
  }
  if (NUMERIC.has(type)) {
    const commit = () => {
      const s = String(draft).replace(/\s/g, "").replace(",", ".");
      let v = s === "" ? null : parseFloat(s);
      if (v != null && isNaN(v)) return setDraft(initial());
      if (v != null && type === FieldType.PERCENT) v /= 100;
      if (v !== raw) onSave(field, v);
    };
    return (
      <div className="relative">
        <input
          type="text"
          inputMode="decimal"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className={`${inputClass} w-full text-right ${type === FieldType.CURRENCY || type === FieldType.PERCENT ? "pr-7" : ""}`}
        />
        {type === FieldType.CURRENCY && <span className="absolute right-2 top-1/2 -translate-y-1/2 text-sm text-gray-400">$</span>}
        {type === FieldType.PERCENT && <span className="absolute right-2 top-1/2 -translate-y-1/2 text-sm text-gray-400">%</span>}
      </div>
    );
  }
  if (type === FieldType.MULTILINE_TEXT) {
    return (
      <textarea
        rows={4}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== (raw || "") && onSave(field, draft || null)}
        className={`${inputClass} w-full`}
      />
    );
  }
  if (TEXT.has(type)) {
    return (
      <input
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== (raw || "") && onSave(field, draft || null)}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className={`${inputClass} w-full`}
      />
    );
  }
  return <ReadOnlyValue record={record} field={field} base={base} />;
}
