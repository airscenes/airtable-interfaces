import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { initializeBlock, useBase, useRecords, useCustomProperties } from "@airtable/blocks/interface/ui";
import { FieldType } from "@airtable/blocks/interface/models";
import CreditList from "./components/CreditList";
import CreditDetail from "./components/CreditDetail";
import NewCreditForm from "./components/NewCreditForm";
import { Message } from "./components/ui";
import { normalize } from "./utils/helpers";
import { parseDepenseRules } from "./utils/depenses";
import "./style.css";

// ─── Custom properties ───────────────────────────────────────────────────────

const findTable = (base, ...names) => {
  const wanted = names.map(normalize);
  return base.tables.find((t) => wanted.includes(normalize(t.name))) || null;
};
const findField = (table, ...names) => {
  if (!table) return undefined;
  const wanted = names.map(normalize);
  return table.fields.find((f) => wanted.includes(normalize(f.name)));
};
const typeIs = (...types) => (f) => {
  try {
    return types.includes(f.config.type);
  } catch {
    return false;
  }
};
const isLink = typeIs(FieldType.MULTIPLE_RECORD_LINKS);
const isCheckbox = typeIs(FieldType.CHECKBOX);

function buildCustomProperties(base, current) {
  const creditsTable = current.creditsTable || findTable(base, "credit_impot", "Crédits d'impôt");
  const canauxTable = current.canauxTable || findTable(base, "Canaux");
  const depensesTable = current.depensesTable || findTable(base, "Dépenses");
  const comptesTable = current.comptesTable || findTable(base, "Comptes");
  const evenementsTable = current.evenementsTable || findTable(base, "Événements", "Evenements");
  const eqEnrTable = current.eqEnrTable || findTable(base, "equipe_enregistrements");
  const eqSpecTable = current.eqSpecTable || findTable(base, "equipe_spectacle");
  const rolesTable = current.rolesTable || findTable(base, "Rôles", "Roles");
  const contactsTable = current.contactsTable || findTable(base, "Contacts");

  const field = (key, label, table, names, extra = {}) => ({
    key,
    label,
    type: "field",
    table,
    defaultValue: findField(table, ...names),
    ...extra,
  });

  const props = [
    // credit_impot
    { key: "creditsTable", label: "Table des crédits d'impôt", type: "table", defaultValue: creditsTable || undefined },
    field("ciNomField", "Crédit : Nom (champ principal)", creditsTable, ["Nom"]),
    field("ciCanalField", "Crédit : lien Canal", creditsTable, ["Canal"], { shouldFieldBeAllowed: isLink }),
    field("ciExerciceField", "Crédit : Exercice", creditsTable, ["Exercice"]),
    field("ciTypeField", "Crédit : Type", creditsTable, ["Type"]),
    field("ciArtisteField", "Crédit : Artiste", creditsTable, ["Artiste"]),
    field("ciTitreField", "Crédit : Titre", creditsTable, ["Titre"]),
    field("ciDateRefField", "Crédit : Date de référence", creditsTable, ["date_reference"]),
    field("ciLimiteField", "Crédit : Limite dépôt SODEC", creditsTable, ["Limite dépôt SODEC"]),
    field("ciEtapeField", "Crédit : Étape", creditsTable, ["Étape"]),
    field("ciDemandeField", "Crédit : Crédit demandé", creditsTable, ["Crédit demandé"]),
    field("ciAccepteField", "Crédit : Crédit accepté", creditsTable, ["Crédit accepté"]),
    field("ciNotesField", "Crédit : Journal (Notes - échanges SODEC)", creditsTable, ["Notes"]),
    field("ciDateTravauxField", "Crédit : Date premier travaux production", creditsTable, ["Date premier travaux production"]),
    // Dossier
    field("ciLienDbField", "Crédit : Lien DB vers le projet", creditsTable, ["Lien DB vers le projet"]),
    field("ciLienGabaritsField", "Crédit : Lien vers gabarits CI", creditsTable, ["Lien vers gabarits CI"]),
    field("ciCertificatField", "Crédit : Certificat (PDF)", creditsTable, ["Certificat"]),
    field("ciInfoFinField", "Crédit : Collecte information financière", creditsTable, ["Collecte information financière"]),
    field("ciInfoQualField", "Crédit : Collecte information qualitative", creditsTable, ["Collecte information qualitative", "Collection information qualitative"]),
    field("ciDateDepotField", "Crédit : Date dépôt du dossier à la SODEC", creditsTable, ["Date dépôt du dossier à la SODEC"]),
    field("ciNoDossierField", "Crédit : # dossier SODEC", creditsTable, ["# dossier SODEC"]),
    // Checklist
    field("ciChkContratField", "Checklist : Contrat production obtenu", creditsTable, ["Contrat production obtenu"]),
    field("ciChkBudgetField", "Checklist : Budget type complété", creditsTable, ["Budget type complété"]),
    field("ciChkVentilationField", "Checklist : Ventilation complétée", creditsTable, ["Ventilation complétée"]),
    field("ciChkStructureField", "Checklist : Structure financière complétée", creditsTable, ["Structure financière complétée"]),
    field("ciChkDeclarationField", "Checklist : Déclaration du demandeur", creditsTable, ["Déclaration du demandeur"]),
    // Per-type fields (colored columns of the TEMPLATE_CI sheet)
    field("ciDateParutionField", "Enregistrement : Date de commercialisation (lookup date_parution)", creditsTable, ["date_parution"]),
    field("ciDureeField", "Enregistrement : Durée totale en minutes", creditsTable, ["Durée totale en minutes"]),
    field("ciCommercialisationField", "Enregistrement : Commercialisation physique / numérique", creditsTable, ["Commercialisation"]),
    field("ciDateBmAlbumField", "Enregistrement : Date BM album", creditsTable, ["Date BM album"]),
    field("ciChkPochetteField", "Checklist enr. : Pochette numérique avec crédits", creditsTable, ["Pochette numérique avec crédits"]),
    field("ciChkLicencesField", "Checklist enr. : Licences de reproductions déposées", creditsTable, ["Licences de reproductions déposées"]),
    field("ciDateBm1erClipField", "Vidéoclip : Date BM 1er clip", creditsTable, ["Date BM 1er clip"]),
    field("ciDateBmClipField", "Vidéoclip : Date BM clip", creditsTable, ["Date BM clip"]),
    field("ciChkPanoramaField", "Checklist clip : Preuve de commercialisation (PANORAMA)", creditsTable, ["Preuve de commercialisation (PANORAMA)"]),
    field("ciChkHyperlienField", "Checklist clip : Hyperlien copie du clip", creditsTable, ["Hyperlien copie du clip"]),
    field("ciNbRepresentationsField", "Spectacle : # de représentations", creditsTable, ["# de représentations"]),
    field("ciDatePremiereField", "Spectacle : Date première présentation devant public", creditsTable, ["Date première présentation devant public"]),
    field("ciDateDebutPhaseField", "Spectacle : Date début de la phase", creditsTable, ["Date début de la phase"]),
    field("ciDateFinPhaseField", "Spectacle : Date fin de la phase", creditsTable, ["Date fin de la phase"]),
    field("ciChkContratsDiffField", "Checklist spectacle : Contrats de diffusion / location de salle", creditsTable, ["Contrats de diffusion / location de salle"]),
    field("ciChkCalendrierField", "Checklist spectacle : Calendrier final", creditsTable, ["Calendrier final"]),
    field("ciChkHistoriqueField", "Checklist spectacle : Historique et description du projet", creditsTable, ["Historique et description du projet"]),
    field("ciChkPiecesField", "Checklist spectacle : Liste des pièces interprétées", creditsTable, ["Liste des pièces interprétées"]),
    field("ciChkPromoField", "Checklist spectacle : Matériel promotionnel avec logos", creditsTable, ["Matériel promotionnel avec logos"]),
    // Personnel clé: the canal's team, read from its team table (one per kind of project)
    { key: "eqEnrTable", label: "Personnel clé : table équipe enregistrement", type: "table", defaultValue: eqEnrTable || undefined },
    field("eqEnrCanalField", "Équipe enr. : lien Canaux", eqEnrTable, ["Enregistrement"], { shouldFieldBeAllowed: isLink }),
    field("eqEnrTravailleursField", "Équipe enr. : lien Travailleurs (ajout)", eqEnrTable, ["Travailleurs"], { shouldFieldBeAllowed: isLink }),
    field("eqEnrTypeField", "Équipe enr. : Type d'équipe (optionnel)", eqEnrTable, ["Type d'équipe"]),
    field("eqEnrNomField", "Équipe enr. : Nom", eqEnrTable, ["Nom"]),
    field("eqEnrRolesField", "Équipe enr. : Rôles", eqEnrTable, ["Rôles"]),
    field("eqEnrCourrielField", "Équipe enr. : Courriel", eqEnrTable, ["Courriel"]),
    field("eqEnrPointsField", "Équipe enr. : Points", eqEnrTable, ["points"]),
    field("eqEnrResidenceField", "Équipe enr. : Statut déclaration de résidence", eqEnrTable, ["Statut déclaration de résidence"]),
    field("eqEnrAttestationField", "Équipe enr. : Attestation obtenue", eqEnrTable, ["attestation_obtenue"]),
    { key: "rolesTable", label: "Personnel clé : table des Rôles (choix des rôles)", type: "table", defaultValue: rolesTable || undefined },
    { key: "contactsTable", label: "Personnel clé : table des Contacts (ajout d'un travailleur)", type: "table", defaultValue: contactsTable || undefined },
    { key: "eqSpecTable", label: "Personnel clé : table équipe spectacle", type: "table", defaultValue: eqSpecTable || undefined },
    field("eqSpecCanalField", "Équipe spec. : lien Canaux", eqSpecTable, ["Spectacle"], { shouldFieldBeAllowed: isLink }),
    field("eqSpecTravailleursField", "Équipe spec. : lien Travailleurs (ajout)", eqSpecTable, ["Travailleurs"], { shouldFieldBeAllowed: isLink }),
    field("eqSpecNomField", "Équipe spec. : Nom", eqSpecTable, ["Nom"]),
    field("eqSpecRolesField", "Équipe spec. : Rôles", eqSpecTable, ["Rôles"]),
    field("eqSpecCourrielField", "Équipe spec. : Courriel", eqSpecTable, ["Courriel"]),
    field("eqSpecPointsField", "Équipe spec. : Points", eqSpecTable, ["points"]),
    field("eqSpecResidenceField", "Équipe spec. : Statut déclaration de résidence", eqSpecTable, ["Statut déclaration de résidence"]),
    field("eqSpecAttestationField", "Équipe spec. : Attestation obtenue", eqSpecTable, ["attestation_obtenue"]),

    // Canaux (new record picker)
    { key: "canauxTable", label: "Table des Canaux", type: "table", defaultValue: canauxTable || undefined },
    field("canauxInactifField", "Canal : Inactif (caché du choix, optionnel)", canauxTable, ["Inactif"], { shouldFieldBeAllowed: isCheckbox }),

    // Dépenses
    { key: "depensesTable", label: "Table des Dépenses", type: "table", defaultValue: depensesTable || undefined },
    field("depCanalField", "Dépense : lien Canaux", depensesTable, ["Canaux"], { shouldFieldBeAllowed: isLink }),
    field("depCompteField", "Dépense : lien Comptes", depensesTable, ["Comptes"], { shouldFieldBeAllowed: isLink }),
    field("depMontantField", "Dépense : Montant", depensesTable, ["Montant"]),
    field("depDateField", "Dépense : Date", depensesTable, ["date_depenses", "Date de facture"]),
    field("depFournisseurField", "Dépense : Fournisseur", depensesTable, ["Fournisseur"]),
    field("depNotesField", "Dépense : Notes", depensesTable, ["notes_depenses", "Notes"]),

    // Événements (Spectacle credits)
    { key: "evenementsTable", label: "Table des Événements (crédits Spectacle)", type: "table", defaultValue: evenementsTable || undefined },
    field("evCanalField", "Événement : lien Canaux", evenementsTable, ["Spectacles", "Canaux", "Canal"], { shouldFieldBeAllowed: isLink }),
    field("evDateField", "Événement : Date", evenementsTable, ["Date de l'événement"]),
    field("evSalleField", "Événement : Salle", evenementsTable, ["nom_salle", "Salles"]),
    field("evVilleField", "Événement : Ville", evenementsTable, ["nom_ville"]),
    field("evStatutField", "Événement : Statut", evenementsTable, ["Statut"]),
    field("evStatutSodecField", "Événement : Statut SODEC (optionnel)", evenementsTable, ["Statut SODEC"]),
    field("evContratField", "Événement : Contrat (pièce jointe, optionnel)", evenementsTable, ["Contrat"]),

    // Comptes
    { key: "comptesTable", label: "Table des Comptes", type: "table", defaultValue: comptesTable || undefined },
    field("comptesNumeroField", "Compte : numéro", comptesTable, ["numero_compte"]),
    {
      key: "depensesFiltresJson",
      label:
        'Filtres de dépenses (JSON) : {"Catégorie":"5100-5199, 52xx, !5250"} ou par type {"Spectacle":{…},"*":{…}}',
      type: "string",
      defaultValue: "",
    },
  ];
  // A field property whose table isn't available (not in Données yet) crashes the SDK.
  return props.filter((p) => p.type !== "field" || p.table);
}

// ─── App ─────────────────────────────────────────────────────────────────────

function CreditsApp({ cfg }) {
  const base = useBase();
  const records = useRecords(cfg.creditsTable);
  const [selectedId, setSelectedId] = useState(null);
  const [showNew, setShowNew] = useState(false);
  const rules = useMemo(() => parseDepenseRules(cfg.depensesFiltresJson), [cfg.depensesFiltresJson]);

  const canEdit = useMemo(() => {
    try {
      return cfg.creditsTable.hasPermissionToUpdateRecords();
    } catch {
      return false;
    }
  }, [cfg.creditsTable]);
  // Why "Nouveau" is disabled (null = enabled). The button is always shown so the reason is visible.
  const createBlocker = useMemo(() => {
    let allowed = false;
    try {
      allowed = cfg.creditsTable.hasPermissionToCreateRecords();
    } catch {
      allowed = false;
    }
    if (!allowed) return "Création non permise : autorisez l’ajout d’enregistrements pour cette extension (réglages de l’élément / permissions de la page).";
    if (!cfg.canauxTable) return "Table des Canaux introuvable : cochez-la comme visible dans Données puis choisissez-la dans les réglages.";
    return null;
  }, [cfg]);

  const selected = selectedId ? (records || []).find((r) => r.id === selectedId) : null;

  if (selectedId) {
    if (!selected) {
      return (
        <div className="p-6 text-gray-600 dark:text-gray-300">
          <button type="button" onClick={() => setSelectedId(null)} className="text-base text-blue-600 dark:text-blue-300 hover:underline mb-3">
            ← Retour à la liste
          </button>
          <div>Chargement de la fiche… (si elle n’apparaît pas, la recherche de la page la masque peut-être)</div>
        </div>
      );
    }
    return <CreditDetail base={base} record={selected} cfg={cfg} canEdit={canEdit} rules={rules} onBack={() => setSelectedId(null)} />;
  }

  return (
    <>
      <CreditList base={base} records={records} cfg={cfg} createBlocker={createBlocker} onOpen={setSelectedId} onNew={() => setShowNew(true)} />
      {showNew && (
        <NewCreditForm
          base={base}
          cfg={cfg}
          creditRecords={records}
          onCancel={() => setShowNew(false)}
          onCreated={(id) => {
            setShowNew(false);
            setSelectedId(id);
          }}
        />
      )}
    </>
  );
}

function Root() {
  const valuesRef = useRef({});
  const [tableIds, setTableIds] = useState("");
  const getProps = useCallback(
    (base) => buildCustomProperties(base, valuesRef.current),
    // Re-evaluate when a table selection changes so field pickers follow the chosen table.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tableIds]
  );
  const { customPropertyValueByKey: cfg, errorState } = useCustomProperties(getProps);
  valuesRef.current = cfg || {};
  useEffect(() => {
    const ids = ["creditsTable", "canauxTable", "depensesTable", "comptesTable"].map((k) => cfg?.[k]?.id || "").join("|");
    setTableIds((prev) => (prev === ids ? prev : ids));
  }, [cfg]);

  const shell = (children) => <div className="min-h-screen bg-gray-gray50 dark:bg-gray-gray800">{children}</div>;

  if (errorState) {
    return shell(
      <div className="p-8 max-w-lg mx-auto">
        <Message tone="red" title="Erreur de configuration">{errorState.message || "Vérifiez les réglages de l'extension."}</Message>
      </div>
    );
  }
  const missing = [
    ["creditsTable", "Table des crédits d'impôt"],
    ["ciCanalField", "Crédit : lien Canal"],
    ["ciExerciceField", "Crédit : Exercice"],
    ["ciTypeField", "Crédit : Type"],
  ].filter(([k]) => !cfg?.[k]);
  if (missing.length) {
    return shell(
      <div className="p-8 max-w-lg mx-auto">
        <Message title="Configuration requise">
          Renseignez dans les réglages de l’extension : {missing.map(([, l]) => l).join(", ")}. Vérifiez aussi que la table et ses champs sont
          cochés comme visibles dans la section Données.
        </Message>
      </div>
    );
  }
  return shell(<CreditsApp cfg={cfg} />);
}

initializeBlock({ interface: () => <Root /> });
