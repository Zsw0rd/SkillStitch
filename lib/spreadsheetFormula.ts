export const FORMULA_LIMIT = 320;

const columns = "ABCDEFGH";
const lastRow = 9;
type CellValue = number | string | null;
type Reference = { column: string; row: number; fixedColumn: boolean; fixedRow: boolean };
type Argument = { value: number | string } | { start: Reference; end?: Reference };
type Formula = { name: string; args: Argument[] };
type Range = { values: CellValue[]; width: number; height: number };
type ReadCell = (address: string) => CellValue;

export class FormulaError extends Error {}

function parseReference(text: string): Reference {
  const [, columnLock, column, rowLock, row] = /^(\$?)([A-H])(\$?)([1-9])$/i.exec(text)!;
  return { column: column.toUpperCase(), row: Number(row), fixedColumn: Boolean(columnLock), fixedRow: Boolean(rowLock) };
}

function parseFormula(input: string): Formula {
  if (input.length > FORMULA_LIMIT) throw new FormulaError("Use a shorter formula.");
  const match = /^=\s*(SUMIFS|COUNTIFS|SUM)\s*\(([\s\S]+)\)$/i.exec(input.trim());
  if (!match) throw new FormulaError("Start with = and use SUM, SUMIFS, or COUNTIFS with arguments in parentheses.");
  const [, name, body] = match;
  const argument = /\s*(?:"((?:[^"]|"")*)"|(\$?[A-H]\$?[1-9])(?:\s*:\s*(\$?[A-H]\$?[1-9]))?|([+-]?\d+(?:\.\d+)?))\s*(,|$)/iy;
  const args: Argument[] = [];
  let position = 0;
  while (position < body.length) {
    const part = argument.exec(body);
    if (!part || (part[5] && argument.lastIndex === body.length)) {
      throw new FormulaError("Check cell references, commas, and quotes. The worksheet covers A1 through H9.");
    }
    const [, text, start, end, numeric] = part;
    if (text !== undefined) args.push({ value: text.replaceAll('""', '"') });
    else if (start) args.push({ start: parseReference(start), ...(end ? { end: parseReference(end) } : {}) });
    else {
      const value = Number(numeric);
      if (!Number.isFinite(value)) throw new FormulaError("Use a finite number.");
      args.push({ value });
    }
    position = argument.lastIndex;
  }
  return { name: name.toUpperCase(), args };
}

export function fillFormulaDown(input: string, rows: number) {
  const { name, args } = parseFormula(input);
  function shift(ref: Reference) {
    const row = ref.row + (ref.fixedRow ? 0 : rows);
    if (row < 1 || row > lastRow) throw new FormulaError("Filling down moved a reference outside the sheet. Fix the ledger row numbers with dollar signs.");
    return `${ref.fixedColumn ? "$" : ""}${ref.column}${ref.fixedRow ? "$" : ""}${row}`;
  }
  const shifted = args.map(arg => {
    if ("value" in arg) return typeof arg.value === "string" ? `"${arg.value.replaceAll('"', '""')}"` : String(arg.value);
    return shift(arg.start) + (arg.end ? `:${shift(arg.end)}` : "");
  });
  return `=${name}(${shifted.join(",")})`;
}

function readRange(arg: Argument, read: ReadCell): Range {
  if ("value" in arg) return { values: [arg.value], width: 1, height: 1 };
  const { start, end = start } = arg;
  const first = columns.indexOf(start.column), last = columns.indexOf(end.column);
  const width = Math.abs(last - first) + 1, height = Math.abs(end.row - start.row) + 1;
  const values: CellValue[] = [];
  for (let row = Math.min(start.row, end.row); row <= Math.max(start.row, end.row); row++) {
    for (let column = Math.min(first, last); column <= Math.max(first, last); column++) {
      values.push(read(columns[column] + row));
    }
  }
  return { values, width, height };
}

function numberSum(values: CellValue[]) {
  const total = values.reduce<number>((sum, value) => sum + (typeof value === "number" ? value : 0), 0);
  if (!Number.isFinite(total)) throw new FormulaError("The result is outside the supported number range.");
  return total;
}

function sameValue(cell: CellValue, criterion: CellValue) {
  if (typeof criterion !== "string" || typeof cell !== "string") return cell === criterion;
  return cell.toLowerCase() === criterion.toLowerCase();
}

export function evaluateFormula(input: string, read: ReadCell) {
  const { name, args } = parseFormula(input);
  if (name === "SUM") return numberSum(args.flatMap(arg => readRange(arg, read).values));

  const sumMode = name === "SUMIFS";
  const pairs = sumMode ? args.slice(1) : args;
  if (!pairs.length || pairs.length % 2) throw new FormulaError("Give each criteria range one matching criterion.");
  if (sumMode && "value" in args[0]) throw new FormulaError("Start SUMIFS with the range containing amounts.");
  const sumRange = sumMode ? readRange(args[0], read) : null;
  let reference = sumRange;
  const criteria: { range: Range; value: CellValue }[] = [];
  for (let index = 0; index < pairs.length; index += 2) {
    const [rangeArg, criterionArg] = [pairs[index], pairs[index + 1]];
    if ("value" in rangeArg) throw new FormulaError("Use a cell reference or range before each criterion.");
    if ("end" in criterionArg) throw new FormulaError("Use a single cell, quoted text, or a number for each criterion.");
    const range = readRange(rangeArg, read);
    reference ??= range;
    if (range.width !== reference.width || range.height !== reference.height) {
      throw new FormulaError("Keep the amount and criteria ranges the same shape and align their invoice rows.");
    }
    const value = readRange(criterionArg, read).values[0];
    if (value === null) throw new FormulaError("Choose a populated cell for your criterion.");
    if (typeof value === "string" && /[<>*?~]/.test(value)) {
      throw new FormulaError("Use exact text or numeric matches in this exercise.");
    }
    criteria.push({ range, value: typeof value === "string" ? value.replace(/^=/, "") : value });
  }
  const matches = criteria[0].range.values.map((_, index) => criteria.every(test => sameValue(test.range.values[index], test.value)));
  return sumRange ? numberSum(sumRange.values.filter((_, index) => matches[index])) : matches.filter(Boolean).length;
}
