import { useEffect, useMemo, useState } from "react";
import { expandRecord, useRecords } from "@airtable/blocks/interface/ui";
import { FieldType } from "@airtable/blocks/interface/models";
import { PaperclipIcon } from "@phosphor-icons/react";
import { Message, SelectBadge } from "./ui";
import { cellIsoDate, cellText, getColSelect, linkedIds } from "../utils/helpers";

const TIME_ZONE = "America/Toronto";

// { date: "YYYY-MM-DD", time: "HH:MM" | "" } of a date / dateTime cell. A dateTime is
// stored in UTC: it is converted to Toronto time, else an evening show lands on the
// next day. A plain date is read as is.
function eventDate(record, field) {
  if (!record || !field) return { date: "", time: "" };
  let v = record.getCellValue(field);
  if (Array.isArray(v)) v = v.find((x) => x) ?? null;
  if (!v) return { date: "", time: "" };
  const s = String(v);
  const isDateTime = field.config.type === FieldType.DATE_TIME || s.includes("T");
  if (!isDateTime) return { date: s.slice(0, 10), time: "", ts: s.slice(0, 10) };
  const d = new Date(s);
  if (isNaN(d)) return { date: s.slice(0, 10), time: "", ts: s.slice(0, 10) };
  const date = d.toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
  const time = d.toLocaleTimeString("fr-CA", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
  // ts: the stored UTC instant, the exact chronological sort key.
  return { date, time, ts: d.toISOString() };
}

// The event's contract files, each opened in a popup (not the row's expanded record).
function ContratLinks({ record, field }) {
  const files = record.getCellValue(field) || [];
  if (!Array.isArray(files) || !files.length) return <span className="text-gray-400">—</span>;
  return (
    <div className="space-y-0.5">
      {files.map((f) => (
        <button
          key={f.id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            window.open(f.url, "contrat", "popup,width=1000,height=900");
          }}
          title={f.filename}
          className="flex items-center gap-1 max-w-[220px] text-blue-600 dark:text-blue-300 hover:underline"
        >
          <PaperclipIcon size={14} className="shrink-0" /> <span className="truncate">{f.filename}</span>
        </button>
      ))}
    </div>
  );
}

// Événements linked to the canal (Spectacle credits), sorted by date, kept to the credit's
// phase (Date début / fin de la phase, each bound optional). Click → expanded record.
export default function EvenementsSection({ base, cfg, canalId, record, onCount }) {
  if (!cfg.evenementsTable || !cfg.evCanalField) {
    return (
      <Message title="Événements non configurés">
        Choisissez la table Événements et son lien vers les Canaux dans les réglages de l’extension.
      </Message>
    );
  }
  if (!canalId) return <Message>Aucun canal lié à cette ligne.</Message>;
  return <EvenementsContent base={base} cfg={cfg} canalId={canalId} record={record} onCount={onCount} />;
}

// onCount(n): number of dated events within the phase, for the block header.
function EvenementsContent({ base, cfg, canalId, record, onCount }) {
  const records = useRecords(cfg.evenementsTable);
  const [showAll, setShowAll] = useState(false);
  const debut = cellIsoDate(record, cfg.ciDateDebutPhaseField);
  const fin = cellIsoDate(record, cfg.ciDateFinPhaseField);
  const hasPhase = !!(debut || fin);

  const all = useMemo(
    () =>
      (records || [])
        .filter((rec) => linkedIds(rec, cfg.evCanalField).includes(canalId))
        .map((rec) => {
          const d = eventDate(rec, cfg.evDateField);
          // Undated events (proposals never booked) are always hidden; dated ones only
          // when outside the phase.
          const shown = !!d.date && (!debut || d.date >= debut) && (!fin || d.date <= fin);
          return { rec, ...d, shown };
        })
        // Chronological, undated last.
        .sort((a, b) => (a.ts || "9999").localeCompare(b.ts || "9999")),
    [records, cfg, canalId, debut, fin]
  );
  const rows = showAll ? all : all.filter((r) => r.shown);
  const shownCount = all.filter((r) => r.shown).length;
  const hidden = all.length - shownCount;
  useEffect(() => {
    onCount?.(shownCount);
    return () => onCount?.(null);
  }, [shownCount, onCount]);

  const header = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500 dark:text-gray-400 mb-2">
      <span>
        {hasPhase ? `Phase du ${debut || "…"} au ${fin || "…"} : ` : "Dates de phase non remplies : "}
        {shownCount} événement{shownCount > 1 ? "s" : ""} daté{shownCount > 1 ? "s" : ""}
      </span>
      {hidden > 0 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="text-blue-600 dark:text-blue-300 hover:underline">
          {showAll ? "Masquer les autres" : `Afficher les ${hidden} autres (${hasPhase ? "hors phase ou " : ""}sans date)`}
        </button>
      )}
    </div>
  );

  if (!rows.length) {
    return (
      <div>
        {header}
        <div className="text-base text-gray-400">{all.length ? (hasPhase ? "Aucun événement daté dans la phase." : "Aucun événement daté.") : "Aucun événement lié à ce canal."}</div>
      </div>
    );
  }

  const cols = [
    cfg.evSalleField && { key: "salle", label: "Salle", render: (r) => cellText(r.rec, cfg.evSalleField) || "—" },
    cfg.evVilleField && { key: "ville", label: "Ville", render: (r) => cellText(r.rec, cfg.evVilleField) || "—" },
    cfg.evStatutField && { key: "statut", label: "Statut", render: (r) => <SelectBadge value={getColSelect(r.rec, cfg.evStatutField, base)} /> },
    cfg.evStatutSodecField && {
      key: "sodec",
      label: "Statut SODEC",
      render: (r) => <SelectBadge value={getColSelect(r.rec, cfg.evStatutSodecField, base)} />,
    },
    cfg.evContratField && { key: "contrat", label: "Contrat", render: (r) => <ContratLinks record={r.rec} field={cfg.evContratField} /> },
  ].filter(Boolean);

  return (
    <div className="overflow-x-auto">
      {header}
      <table className="w-full text-base">
        <thead>
          <tr className="text-left text-sm text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-600">
            <th className="py-1 pr-3 font-medium">Date</th>
            {cols.map((c) => (
              <th key={c.key} className="py-1 pr-3 font-medium">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.rec.id}
              onClick={() => expandRecord(r.rec)}
              className={`border-b border-gray-100 dark:border-gray-700 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-600 ${!r.shown ? "text-gray-400" : ""}`}
            >
              <td className="py-1.5 pr-3 whitespace-nowrap">
                {r.date || "—"}
                {r.time && <span className="text-gray-400"> {r.time}</span>}
              </td>
              {cols.map((c) => (
                <td key={c.key} className="py-1.5 pr-3">{c.render(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
