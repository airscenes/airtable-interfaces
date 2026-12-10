import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";

// Ayant-droit invoice. Input is plain data resolved by the caller:
//   { numero, date, periodLabel, organisme, adresse,
//     lines: [{ canalName, etatDate, part, montant }], sousTotal, tps, tvq, total,
//     noTps, noTvq, banque: { institution, transit, compte }, client: { nom, adresse } | null }
// Fournisseur = the ayant-droit (it is a self-billed invoice); Client = the canaux' producteur.
// Taxes are the sums of the Dépense lines' TPS / TVQ (never recomputed here); the tax
// numbers and bank details come from the Organisme record.
// Built-in Helvetica only: it covers French accents (WinAnsi), no font to fetch.

// fr-FR groups thousands with U+202F (narrow no-break space), missing from built-in
// Helvetica (rendered as "/"): swap it for a regular no-break space.
const fmt = (v) => `${(Number(v) || 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  .replace(/[\u202f\u2009]/g, "\u00a0")} $`;
const fmtPct = (v) => `${((Number(v) || 0) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;

const styles = StyleSheet.create({
  page: { paddingVertical: 44, paddingHorizontal: 48, fontFamily: "Helvetica", fontSize: 10, color: "#111827" },
  header: { flexDirection: "row", justifyContent: "space-between" },
  muted: { color: "#6b7280", marginTop: 2 },
  headerRight: { alignItems: "flex-end" },
  title: { fontFamily: "Helvetica-Bold", fontSize: 20, color: "#13324b", textAlign: "right" },
  meta: { textAlign: "right", marginTop: 3 },
  parties: { marginTop: 28, flexDirection: "row", justifyContent: "space-between" },
  party: { width: "47%" },
  label: { fontFamily: "Helvetica-Bold", fontSize: 9, color: "#6b7280", marginBottom: 3 },
  dest: { fontFamily: "Helvetica-Bold", fontSize: 11 },
  table: { marginTop: 24 },
  th: { flexDirection: "row", backgroundColor: "#13324b", color: "#ffffff", fontFamily: "Helvetica-Bold", paddingVertical: 6, paddingHorizontal: 8 },
  tr: { flexDirection: "row", paddingVertical: 6, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: "#e5e7eb" },
  cCanal: { flex: 1 },
  cPart: { width: 70, textAlign: "right" },
  cMontant: { width: 100, textAlign: "right" },
  totals: { marginTop: 10, marginLeft: "auto", width: 300 },
  sumRow: { flexDirection: "row", paddingVertical: 3, paddingHorizontal: 8 },
  sumLabel: { flex: 1 },
  sumNo: { color: "#6b7280", fontSize: 9 },
  sumValue: { width: 100, textAlign: "right" },
  totalRow: { flexDirection: "row", marginTop: 4, paddingTop: 6, paddingHorizontal: 8, borderTopWidth: 1, borderTopColor: "#13324b" },
  totalLabel: { flex: 1, fontFamily: "Helvetica-Bold", fontSize: 12 },
  totalValue: { fontFamily: "Helvetica-Bold", fontSize: 12, width: 100, textAlign: "right" },
  bank: { marginTop: 28, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#e5e7eb" },
  bankRow: { flexDirection: "row", marginTop: 2 },
  bankLabel: { width: 90, color: "#6b7280" },
});

// Bank detail rows that have a value, in the usual cheque order.
const bankRows = (b = {}) => [["Institution", b.institution], ["Transit", b.transit], ["Compte", b.compte]]
  .filter(([, v]) => v);

export function InvoicePdf({ data }) {
  return (
    <Document title={`Facture ${data.numero}`}>
      <Page size="LETTER" style={styles.page}>
        <View style={styles.header}>
          <View />
          <View style={styles.headerRight}>
            <Text style={styles.title}>FACTURE AUTO-GÉNÉRÉE</Text>
            {/* "5667 - JoFresh - 2026-10" → the autonumber on its own line, the rest below. */}
            {(() => {
              const [no, ...rest] = String(data.numero || "").split(" - ");
              return (
                <>
                  <Text style={styles.meta}>Numéro de facture : {no}</Text>
                  {rest.length > 0 && <Text style={styles.meta}>{rest.join(" - ")}</Text>}
                </>
              );
            })()}
            <Text style={styles.meta}>Date : {data.date}</Text>
            <Text style={styles.meta}>Période : {data.periodLabel}</Text>
          </View>
        </View>

        <View style={styles.parties}>
          <View style={styles.party}>
            <Text style={styles.label}>FOURNISSEUR</Text>
            <Text style={styles.dest}>{data.organisme}</Text>
            {data.adresse ? <Text style={styles.muted}>{data.adresse}</Text> : null}
          </View>
          {data.client ? (
            <View style={styles.party}>
              <Text style={styles.label}>CLIENT</Text>
              <Text style={styles.dest}>{data.client.nom}</Text>
              {data.client.adresse ? <Text style={styles.muted}>{data.client.adresse}</Text> : null}
            </View>
          ) : null}
        </View>

        <View style={styles.table}>
          <View style={styles.th}>
            <Text style={styles.cCanal}>Canal</Text>
            <Text style={styles.cPart}>Part</Text>
            <Text style={styles.cMontant}>Montant</Text>
          </View>
          {data.lines.map((l, i) => (
            <View key={i} style={styles.tr} wrap={false}>
              {/* "27000-R | SURVIVANT - Souldia | Enregistrement Sonore" → drop the canal type after the last "|". */}
              <Text style={styles.cCanal}>{String(l.canalName || "").split(" | ").slice(0, 2).join(" | ")}</Text>
              <Text style={styles.cPart}>{l.part == null ? "" : fmtPct(l.part)}</Text>
              <Text style={styles.cMontant}>{fmt(l.montant)}</Text>
            </View>
          ))}
        </View>

        <View style={styles.totals} wrap={false}>
          <View style={styles.sumRow}>
            <Text style={styles.sumLabel}>Sous-total</Text>
            <Text style={styles.sumValue}>{fmt(data.sousTotal)}</Text>
          </View>
          <View style={styles.sumRow}>
            <Text style={styles.sumLabel}>
              TPS 5 %{"  "}<Text style={styles.sumNo}>{data.noTps ? `(${data.noTps})` : "(non inscrit)"}</Text>
            </Text>
            <Text style={styles.sumValue}>{fmt(data.tps)}</Text>
          </View>
          <View style={styles.sumRow}>
            <Text style={styles.sumLabel}>
              TVQ 9,975 %{"  "}<Text style={styles.sumNo}>{data.noTvq ? `(${data.noTvq})` : "(non inscrit)"}</Text>
            </Text>
            <Text style={styles.sumValue}>{fmt(data.tvq)}</Text>
          </View>
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>TOTAL</Text>
            <Text style={styles.totalValue}>{fmt(data.total)}</Text>
          </View>
        </View>

        {bankRows(data.banque).length > 0 && (
          <View style={styles.bank} wrap={false}>
            <Text style={styles.label}>COORDONNÉES BANCAIRES</Text>
            {bankRows(data.banque).map(([label, value]) => (
              <View key={label} style={styles.bankRow}>
                <Text style={styles.bankLabel}>{label}</Text>
                <Text>{value}</Text>
              </View>
            ))}
          </View>
        )}
      </Page>
    </Document>
  );
}
