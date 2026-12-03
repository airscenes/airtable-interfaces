import { useEffect, useRef, useState } from "react";
import { AIRTABLE_COLORS } from "../utils/helpers";

export function SelectBadge({ value }) {
  if (!value || !value.text) return <span className="text-gray-400">—</span>;
  const palette = value.color ? AIRTABLE_COLORS[value.color] : null;
  if (!palette) return <span>{value.text}</span>;
  return (
    <span
      style={{
        backgroundColor: palette.bg,
        color: palette.text,
        padding: "1px 8px",
        borderRadius: 9999,
        fontSize: 12,
        fontWeight: 500,
        whiteSpace: "nowrap",
        display: "inline-block",
        maxWidth: "100%",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
    >
      {value.text}
    </span>
  );
}

const ARROW =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%23888' stroke-width='1.5' fill='none'/%3E%3C/svg%3E\")";

export const selectClass =
  "appearance-none text-base border border-gray-300 dark:border-gray-600 rounded-md pl-2 pr-7 py-1.5 bg-white dark:bg-gray-gray700 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-400";
export const selectStyle = { backgroundImage: ARROW, backgroundRepeat: "no-repeat", backgroundPosition: "right 8px center" };

export const inputClass =
  "text-base border border-gray-300 dark:border-gray-600 rounded-md px-2 py-1.5 bg-white dark:bg-gray-gray700 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:opacity-60";

// Dropdown with checkboxes. options: [{ value, label }]; selected: Set of values (empty = all).
export function MultiSelectFilter({ label, options, selected, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = (v) => {
    const next = new Set(selected);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    onChange(next);
  };
  const summary = selected.size === 0 ? "Tous" : selected.size === 1 ? Array.from(selected)[0] : `${selected.size} choisis`;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className={`${selectClass} min-w-[130px] text-left ${selected.size ? "ring-1 ring-blue-400" : ""}`}
        style={selectStyle}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="text-gray-500 dark:text-gray-400 mr-1">{label} :</span>
        <span className="font-medium">{summary}</span>
      </button>
      {open && (
        <div className="absolute z-20 mt-1 min-w-[220px] max-h-72 overflow-auto bg-white dark:bg-gray-gray700 border border-gray-200 dark:border-gray-600 rounded-md shadow-lg py-1">
          {selected.size > 0 && (
            <button
              type="button"
              className="w-full text-left px-3 py-1 text-sm text-blue-600 dark:text-blue-300 hover:underline"
              onClick={() => onChange(new Set())}
            >
              Tout effacer
            </button>
          )}
          {options.length === 0 && <div className="px-3 py-1.5 text-base text-gray-400">Aucune valeur</div>}
          {options.map((o) => (
            <label
              key={o.value}
              className="flex items-center gap-2 px-3 py-1.5 text-base cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-100"
            >
              <input type="checkbox" checked={selected.has(o.value)} onChange={() => toggle(o.value)} />
              <span className="truncate">{o.label}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function Message({ tone = "yellow", title, children }) {
  const tones = {
    yellow: "bg-yellow-50 dark:bg-yellow-900/30 border-yellow-200 dark:border-yellow-800 text-yellow-800 dark:text-yellow-200",
    red: "bg-red-50 dark:bg-red-900/30 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300",
  };
  return (
    <div className={`border rounded-lg p-4 ${tones[tone]}`}>
      {title && <div className="font-semibold mb-1">{title}</div>}
      <div className="text-base">{children}</div>
    </div>
  );
}
