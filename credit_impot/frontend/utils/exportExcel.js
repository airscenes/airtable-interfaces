import ExcelJS from "exceljs";

const CURRENCY_FMT = '# ##0.00 "$"';

// One sheet built in code: the list columns, rows as filtered / sorted on screen.
// rows: [{ exercice, type, artiste, titre, limite, etape, demande, accepte }]
export async function exportCreditsExcel(rows, filename) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Crédits d'impôt");
  ws.columns = [
    { header: "Exercice", key: "exercice", width: 10 },
    { header: "Type", key: "type", width: 22 },
    { header: "Artiste", key: "artiste", width: 28 },
    { header: "Titre", key: "titre", width: 40 },
    { header: "Limite dépôt SODEC", key: "limite", width: 18 },
    { header: "Étape", key: "etape", width: 22 },
    { header: "Crédit demandé ($)", key: "demande", width: 18, style: { numFmt: CURRENCY_FMT } },
    { header: "Crédit accepté ($)", key: "accepte", width: 18, style: { numFmt: CURRENCY_FMT } },
  ];
  for (const r of rows) ws.addRow(r);
  const header = ws.getRow(1);
  header.font = { bold: true };
  header.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];

  const out = await wb.xlsx.writeBuffer();
  const blob = new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
