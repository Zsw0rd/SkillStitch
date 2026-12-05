export const SPREADSHEET_VERSION = "supplier-invoice-review-v1";
export const SHEET_CELLS = ["G2", "H2", "G3", "H3", "G4", "H4", "G5"] as const;
export type SheetCell = typeof SHEET_CELLS[number];
export type InvoiceFormulas = Record<SheetCell, string>;

type Invoice = readonly [id: string, team: string, status: "Paid" | "Open" | "Void", amount: number];
export type InvoiceSheet = { teams: readonly [string, string, string]; invoices: readonly Invoice[] };

export const EXAMPLE_SHEET: InvoiceSheet = {
  teams: ["Finance", "Operations", "Sales"],
  invoices: [
    ["INV-101", "Operations", "Paid", 1200],
    ["INV-102", "Finance", "Paid", 750],
    ["INV-103", "Operations", "Open", 300],
    ["INV-104", "Finance", "Open", 500],
    ["INV-105", "Sales", "Void", 200],
    ["INV-106", "Operations", "Paid", 1200],
    ["INV-107", "Finance", "Paid", 250],
    ["INV-108", "Operations", "Open", 450],
  ],
};
