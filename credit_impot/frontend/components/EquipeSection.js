import { useEffect, useMemo, useRef, useState } from "react";
import { expandRecord, useRecords } from "@airtable/blocks/interface/ui";
import { PencilSimpleIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import FieldEditor from "./FieldEditor";
import { Message, inputClass, selectClass, selectStyle } from "./ui";
import { cellNumber, cellText, linkedIds, normalize } from "../utils/helpers";

// SODEC caps the key personnel points.
const MAX_POINTS = 5;

// The table set in the settings, else the field's linked table when the SDK finds it.
const linkedTable = (base, field, configured) => {
  if (configured) return configured;
  const id = field?.config?.options?.linkedTableId;
  return id ? base.getTableByIdIfExists(id) : null;
};
const can = (fn) => {
  try {
    return fn();
  } catch {
    return false;
  }
};

// The canal's team as a table, read from the team table of the credit's kind
// (equipe_enregistrements for every type but Spectacle, equipe_spectacle for Spectacle):
// the rows whose link field points to the canal. Rôles are edited in place (the points
// follow, they are a rollup of the roles); a worker (Contacts) can be added to the team.
// `prefix` = "eqEnr" or "eqSpec": the cfg keys are `${prefix}Table`, `${prefix}CanalField`, …
// Section title, with an optional action at the right ("Ajouter un travailleur").
function Header({ title, action = null }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-3 min-h-[32px]">
      <div className="text-sm font-semibold uppercase text-gray-500 dark:text-gray-400">{title}</div>
      {action}
    </div>
  );
}

export default function EquipeSection({ title, base, cfg, canalId, prefix, teamType }) {
  const table = cfg[`${prefix}Table`];
  const canalField = cfg[`${prefix}CanalField`];
  if (!table || !canalField) {
    return (
      <>
        <Header title={title} />
        <Message title="Équipe non configurée">
          Choisissez la table d’équipe et son lien vers les Canaux dans les réglages de l’extension.
        </Message>
      </>
    );
  }
  if (!canalId) {
    return (
      <>
        <Header title={title} />
        <Message>Aucun canal lié à cette ligne.</Message>
      </>
    );
  }
  const rolesTable = linkedTable(base, cfg[`${prefix}RolesField`], cfg.rolesTable);
  const props = { title, base, cfg, canalId, prefix, teamType, table, canalField };
  return rolesTable ? <EquipeWithRoles {...props} rolesTable={rolesTable} /> : <EquipeTable {...props} roles={null} />;
}

// useRecords needs a table: the Rôles table is only read when it is visible in Données.
function EquipeWithRoles({ rolesTable, ...props }) {
  const roleRecords = useRecords(rolesTable);
  const roles = useMemo(
    () => (roleRecords || []).map((r) => ({ id: r.id, name: r.name || "—" })).sort((a, b) => a.name.localeCompare(b.name, "fr")),
    [roleRecords]
  );
  return <EquipeTable {...props} roles={roles} />;
}

function EquipeTable({ title, base, cfg, canalId, prefix, teamType, table, canalField, roles }) {
  const records = useRecords(table);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const nomField = cfg[`${prefix}NomField`];
  const rolesField = cfg[`${prefix}RolesField`];
  const pointsField = cfg[`${prefix}PointsField`];
  const courrielField = cfg[`${prefix}CourrielField`];
  const travailleursField = cfg[`${prefix}TravailleursField`];
  const residenceField = cfg[`${prefix}ResidenceField`];
  const attestationField = cfg[`${prefix}AttestationField`];
  const contactsTable = linkedTable(base, travailleursField, cfg.contactsTable);

  const mayUpdate = can(() => table.hasPermissionToUpdateRecords());
  const canEdit = !!(roles && rolesField) && mayUpdate;
  // Why the roles stay read-only, shown under the table.
  const rolesHint = !rolesField
    ? null
    : !roles
      ? "Rôles en lecture seule : choisissez la table des Rôles dans les réglages de l’extension (et cochez-la comme visible dans Données)."
      : !mayUpdate
        ? "Rôles en lecture seule : vous n’avez pas la permission de modifier la table d’équipe."
        : null;
  const mayCreate = can(() => table.hasPermissionToCreateRecords());
  const canDelete = can(() => table.hasPermissionToDeleteRecords());
  const canCreate = !!(contactsTable && travailleursField) && mayCreate;
  // Why "Ajouter un travailleur" is missing, shown under the table.
  const addHint = !travailleursField
    ? "Ajout impossible : choisissez le champ « lien Travailleurs » de la table d’équipe dans les réglages."
    : !contactsTable
      ? "Ajout impossible : choisissez la table des Contacts dans les réglages (et cochez-la comme visible dans Données)."
      : !mayCreate
        ? "Ajout impossible : l’extension n’a pas la permission de créer des entrées dans la table d’équipe (Actions d’utilisateur → Ajouter des entrées)."
        : null;

  const rows = useMemo(
    () =>
      (records || [])
        .filter((rec) => linkedIds(rec, canalField).includes(canalId))
        .sort((a, b) => cellText(a, nomField).localeCompare(cellText(b, nomField), "fr")),
    [records, canalField, canalId, nomField]
  );
  const totalPoints = pointsField ? rows.reduce((sum, rec) => sum + (cellNumber(rec, pointsField) || 0), 0) : null;

  const run = async (fn) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      console.error(e);
      setError(e.message || String(e));
    }
  };
  const canChangeWorker = !!(contactsTable && travailleursField) && mayUpdate;
  const changeWorker = (rec, contactId) => run(() => table.updateRecordAsync(rec, { [travailleursField.id]: [{ id: contactId }] }));
  const saveField = (rec) => (field, value) => run(() => table.updateRecordAsync(rec, { [field.id]: value }));
  const removeMember = (rec) => run(() => table.deleteRecordAsync(rec));
  const saveRoles = (rec, ids) => run(() => table.updateRecordAsync(rec, { [rolesField.id]: ids.map((id) => ({ id })) }));
  const addWorker = (contactId, roleIds) =>
    run(async () => {
      const fields = { [canalField.id]: [{ id: canalId }], [travailleursField.id]: [{ id: contactId }] };
      if (rolesField && roleIds.length) fields[rolesField.id] = roleIds.map((id) => ({ id }));
      // equipe_enregistrements holds both the Enregistrements and the Vidéoclips teams.
      const typeField = cfg[`${prefix}TypeField`];
      const choice = typeField?.config?.options?.choices?.find((c) => c.name === teamType);
      if (choice) fields[typeField.id] = { id: choice.id };
      await table.createRecordAsync(fields);
    });

  const cols = [
    nomField && {
      key: "nom",
      label: "Nom",
      edit: canChangeWorker,
      render: (rec) =>
        canChangeWorker ? (
          <WorkerCell name={cellText(rec, nomField)} contactsTable={contactsTable} onChange={(id) => changeWorker(rec, id)} onOpen={() => expandRecord(rec)} />
        ) : (
          cellText(rec, nomField) || "—"
        ),
    },
    rolesField && {
      key: "roles",
      label: "Rôle",
      edit: canEdit,
      render: (rec) =>
        canEdit ? (
          <RolesPicker selected={linkedIds(rec, rolesField)} roles={roles} onChange={(ids) => saveRoles(rec, ids)} />
        ) : (
          cellText(rec, rolesField) || "—"
        ),
    },
    pointsField && { key: "points", label: "Points", numeric: true, render: (rec) => cellText(rec, pointsField) || "—" },
    courrielField && { key: "courriel", label: "Courriel", render: (rec) => cellText(rec, courrielField) || "—" },
    // Editable in place through FieldEditor (single select, checkbox).
    residenceField && {
      key: "residence",
      label: "Déclaration de résidence",
      edit: true,
      render: (rec) => <FieldEditor record={rec} field={residenceField} base={base} canEdit={mayUpdate} onSave={saveField(rec)} />,
    },
    attestationField && {
      key: "attestation",
      label: "Attestation",
      edit: true,
      center: true,
      render: (rec) => <FieldEditor record={rec} field={attestationField} base={base} canEdit={mayUpdate} onSave={saveField(rec)} />,
    },
  ].filter(Boolean);

  return (
    <div className="space-y-3">
      <Header
        title={title}
        action={
          canCreate && !adding ? (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="inline-flex items-center gap-1.5 text-base px-3 py-1.5 rounded-md border border-gray-300 dark:border-gray-500 hover:bg-gray-100 dark:hover:bg-gray-600"
            >
              <PlusIcon size={16} /> Ajouter un travailleur
            </button>
          ) : null
        }
      />
      {canCreate && adding && (
        <AddWorkerForm contactsTable={contactsTable} roles={roles} rolesField={rolesField} onAdd={addWorker} onClose={() => setAdding(false)} />
      )}
      {error && <Message tone="red" title="Erreur d'enregistrement">{error}</Message>}
      {rows.length === 0 ? (
        <div className="text-base text-gray-400">Aucune personne dans l’équipe de ce canal.</div>
      ) : (
        // No overflow-x-auto here: it would clip the roles dropdown.
        <div>
          <table className="w-full text-base">
            <thead>
              <tr className="text-left text-sm text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-600">
                {cols.map((c) => (
                  <th key={c.key} className={`py-1 pr-3 font-medium ${c.numeric ? "text-right" : c.center ? "text-center" : ""}`}>{c.label}</th>
                ))}
                {canDelete && <th className="w-8" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((rec) => (
                <tr
                  key={rec.id}
                  onClick={() => expandRecord(rec)}
                  className="border-b border-gray-100 dark:border-gray-700 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-600"
                >
                  {cols.map((c) => (
                    <td
                      key={c.key}
                      // The roles picker is edited in place: its clicks don't open the record.
                      onClick={c.edit ? (e) => e.stopPropagation() : undefined}
                      className={`py-1.5 pr-3 ${c.numeric ? "text-right tabular-nums" : c.center ? "text-center" : ""} ${c.edit ? "cursor-default" : ""}`}
                    >
                      {c.render(rec)}
                    </td>
                  ))}
                  {canDelete && (
                    <td className="py-1.5 text-right cursor-default" onClick={(e) => e.stopPropagation()}>
                      <DeleteButton onConfirm={() => removeMember(rec)} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            {totalPoints != null && (
              <tfoot>
                <tr className="font-semibold">
                  {cols.map((c, i) => (
                    <td key={c.key} className={`py-1.5 pr-3 ${c.numeric ? "text-right tabular-nums" : ""}`}>
                      {c.key === "points" ? (
                        <>
                          {Math.min(totalPoints, MAX_POINTS)} / {MAX_POINTS}
                          {totalPoints > MAX_POINTS && <span className="font-normal text-gray-400"> ({totalPoints})</span>}
                        </>
                      ) : i === 0 ? (
                        "Total des points"
                      ) : (
                        ""
                      )}
                    </td>
                  ))}
                  {canDelete && <td />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {rolesHint && <div className="text-sm text-orange-700 dark:text-orange-300">{rolesHint}</div>}
      {addHint && <div className="text-sm text-orange-700 dark:text-orange-300">{addHint}</div>}
    </div>
  );
}

// Trash icon; a first click asks for confirmation (window.confirm may be blocked in the
// extension iframe), the second one deletes the team row.
function DeleteButton({ onConfirm }) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return undefined;
    const t = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(t);
  }, [confirming]);
  if (confirming) {
    return (
      <button type="button" onClick={onConfirm} className="text-sm px-2 py-0.5 rounded-md bg-red-600 text-white hover:opacity-90 whitespace-nowrap">
        Supprimer ?
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setConfirming(true)}
      title="Retirer de l’équipe"
      className="p-1 rounded-md text-gray-400 hover:text-red-600 hover:bg-gray-100 dark:hover:bg-gray-600"
    >
      <TrashIcon size={16} />
    </button>
  );
}

// Dropdown with checkboxes over the Rôles records; saves on every tick.
function RolesPicker({ selected, roles, onChange }) {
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

  const set = new Set(selected);
  const toggle = (id) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange([...next]);
  };
  const names = (roles || []).filter((r) => set.has(r.id)).map((r) => r.name);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className={`${selectClass} w-full min-w-[160px] text-left pr-7`}
        style={selectStyle}
        onClick={() => setOpen((o) => !o)}
      >
        {names.length ? names.join(", ") : <span className="text-gray-400">Choisir…</span>}
      </button>
      {open && (
        <div className="absolute z-20 mt-1 min-w-[240px] max-h-72 overflow-auto bg-white dark:bg-gray-gray700 border border-gray-200 dark:border-gray-600 rounded-md shadow-lg py-1">
          {(roles || []).length === 0 && <div className="px-3 py-1.5 text-base text-gray-400">Aucun rôle</div>}
          {(roles || []).map((r) => (
            <label
              key={r.id}
              className="flex items-center gap-2 px-3 py-1.5 text-base cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-100"
            >
              <input type="checkbox" checked={set.has(r.id)} onChange={() => toggle(r.id)} />
              <span className="truncate">{r.name}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

// Search box over the Contacts records; calls onPick(record).
function ContactSearch({ contactsTable, onPick }) {
  const contacts = useRecords(contactsTable);
  const [search, setSearch] = useState("");
  const matches = useMemo(() => {
    const q = normalize(search.trim());
    if (!q) return [];
    return (contacts || [])
      .filter((c) => normalize(c.name).includes(q))
      .sort((a, b) => (a.name || "").localeCompare(b.name || "", "fr"))
      .slice(0, 50);
  }, [contacts, search]);
  return (
    <div>
      <input
        autoFocus
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Rechercher un travailleur…"
        className={`${inputClass} w-full mb-1`}
      />
      {search.trim() && (
        <div className="max-h-56 overflow-auto border border-gray-200 dark:border-gray-600 rounded-md bg-white dark:bg-gray-gray700">
          {matches.length === 0 && <div className="px-3 py-2 text-base text-gray-400">Aucun contact</div>}
          {matches.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onPick(c)}
              className="block w-full text-left px-3 py-1.5 text-base hover:bg-blue-50 dark:hover:bg-gray-600 truncate"
            >
              {c.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Name of the team member, with a pencil to replace the worker (Travailleurs link).
function WorkerCell({ name, contactsTable, onChange, onOpen }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <div className="relative min-w-[220px]">
        <ContactSearch
          contactsTable={contactsTable}
          onPick={(c) => {
            setEditing(false);
            onChange(c.id);
          }}
        />
        <button type="button" onClick={() => setEditing(false)} className="text-sm text-gray-500 dark:text-gray-400 hover:underline">
          Annuler
        </button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1 group">
      <button type="button" onClick={onOpen} className="text-left hover:underline">
        {name || "—"}
      </button>
      <button
        type="button"
        onClick={() => setEditing(true)}
        title="Changer le travailleur"
        className="p-1 rounded-md text-gray-400 opacity-0 group-hover:opacity-100 hover:bg-gray-100 dark:hover:bg-gray-600"
      >
        <PencilSimpleIcon size={14} />
      </button>
    </div>
  );
}

// "Ajouter un travailleur": search a Contacts record, pick its roles, create the team row.
function AddWorkerForm({ contactsTable, roles, rolesField, onAdd, onClose }) {
  const [contact, setContact] = useState(null);
  const [roleIds, setRoleIds] = useState([]);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    await onAdd(contact.id, roleIds);
    setSaving(false);
    onClose();
  };

  return (
    <div className="border border-gray-200 dark:border-gray-600 rounded-md p-3 space-y-3">
      {contact ? (
        <div className="flex items-center justify-between gap-2 border border-blue-300 dark:border-blue-500 rounded-md px-3 py-2 text-base">
          <span className="truncate">{contact.name}</span>
          <button type="button" className="text-blue-600 dark:text-blue-300 text-sm hover:underline shrink-0" onClick={() => setContact(null)}>
            Changer
          </button>
        </div>
      ) : (
        <ContactSearch contactsTable={contactsTable} onPick={setContact} />
      )}
      {roles && rolesField && (
        <div>
          <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">Rôle</label>
          <RolesPicker selected={roleIds} roles={roles} onChange={setRoleIds} />
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="text-base px-3 py-1.5 rounded-md hover:bg-gray-100 dark:hover:bg-gray-600">
          Annuler
        </button>
        <button
          type="button"
          disabled={!contact || saving}
          onClick={submit}
          className="text-base px-3 py-1.5 rounded-md bg-blue-blue text-white hover:opacity-90 disabled:opacity-50"
        >
          {saving ? "Ajout…" : "Ajouter"}
        </button>
      </div>
    </div>
  );
}
