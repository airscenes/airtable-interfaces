import { useEffect, useState } from "react";
import { FieldType } from "@airtable/blocks/interface/models";
import { expandRecord } from "@airtable/blocks/interface/ui";
import { ArrowSquareOutIcon, CheckIcon, PaperclipIcon } from "@phosphor-icons/react";
import { SelectBadge, inputClass, selectClass, selectStyle } from "./ui";
import { COMPUTED_TYPES, cellIsoDate, fmtCurrency, getColSelect, getFieldChoices } from "../utils/helpers";

const NUMERIC = new Set([FieldType.NUMBER, FieldType.CURRENCY, FieldType.PERCENT]);
const TEXT = new Set([FieldType.SINGLE_LINE_TEXT, FieldType.EMAIL, FieldType.URL, FieldType.PHONE_NUMBER]);

// Read-only rendering of any cell.
function ReadOnlyValue({ record, field, base }) {
  const type = field.config.type;
  const resultType = field.config.options?.result?.type;
  if (type === FieldType.CHECKBOX) {
    return record.getCellValue(field) ? <CheckIcon size={16} weight="bold" className="text-green-600" /> : <span className="text-gray-400">—</span>;
  }
  // Linked records, direct or looked up (e.g. the canal's team): one pill per record.
  if (type === FieldType.MULTIPLE_RECORD_LINKS || resultType === FieldType.MULTIPLE_RECORD_LINKS) {
    const v = record.getCellValue(field) || [];
    const names = v.map((x) => x?.name ?? x?.value?.name ?? (typeof x?.value === "string" ? x.value : "")).filter(Boolean);
    if (!names.length) return <span className="text-gray-400">—</span>;
    return (
      <div className="flex flex-wrap gap-1">
        {names.map((n, i) => (
          <span key={i} className="text-base px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-600 text-gray-700 dark:text-gray-100">{n}</span>
        ))}
      </div>
    );
  }
  if (type === FieldType.URL) {
    const url = record.getCellValue(field);
    return url ? (
      <a href={url} target="_blank" rel="noreferrer" className="text-blue-600 dark:text-blue-300 hover:underline break-all">{url}</a>
    ) : (
      <span>—</span>
    );
  }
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

  // Files can't be uploaded from an extension: list them and open the record to add some.
  if (type === FieldType.MULTIPLE_ATTACHMENTS) {
    const files = raw || [];
    return (
      <div className="space-y-1">
        {files.map((f) => (
          <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-base text-blue-600 dark:text-blue-300 hover:underline">
            <PaperclipIcon size={14} className="shrink-0" /> <span className="truncate">{f.filename}</span>
          </a>
        ))}
        {!files.length && <div className="text-base text-gray-400">Aucun fichier</div>}
        {canEdit && (
          <button type="button" onClick={() => expandRecord(record)} className="text-sm text-gray-500 dark:text-gray-400 hover:underline">
            {files.length ? "Gérer les fichiers" : "Ajouter un fichier"}
          </button>
        )}
      </div>
    );
  }

  if (!editable) return <ReadOnlyValue record={record} field={field} base={base} />;

  if (type === FieldType.URL) {
    return (
      <div className="flex items-center gap-2">
        <input
          type="url"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => draft !== (raw || "") && onSave(field, draft.trim() || null)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className={`${inputClass} w-full`}
        />
        {raw && (
          <a href={raw} target="_blank" rel="noreferrer" title="Ouvrir le lien" className="text-blue-600 dark:text-blue-300 shrink-0">
            <ArrowSquareOutIcon size={16} />
          </a>
        )}
      </div>
    );
  }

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
  if (type === FieldType.MULTIPLE_SELECTS) {
    const choices = getFieldChoices(field, base) || [];
    const selected = new Set((raw || []).map((c) => c.name));
    const toggle = (name) => {
      const next = choices.filter((c) => (c.name === name ? !selected.has(name) : selected.has(c.name)));
      onSave(field, next.map((c) => ({ name: c.name })));
    };
    return (
      <div className="flex flex-wrap gap-1">
        {choices.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => toggle(c.name)}
            className={`text-base px-2.5 py-1 rounded-md border transition-colors ${
              selected.has(c.name)
                ? "bg-blue-blue text-white border-blue-blue"
                : "bg-white dark:bg-gray-gray700 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:border-blue-400"
            }`}
          >
            {c.name}
          </button>
        ))}
      </div>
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
        {type === FieldType.CURRENCY && <span className="absolute right-2 top-1/2 -translate-y-1/2 text-base text-gray-400">$</span>}
        {type === FieldType.PERCENT && <span className="absolute right-2 top-1/2 -translate-y-1/2 text-base text-gray-400">%</span>}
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
