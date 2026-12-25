/** Rupees in Indian format; paise only when there are any. */
export function formatRs(value) {
  const n = Number(value) || 0;
  const paise = !Number.isInteger(Math.round(n * 100) / 100);
  return n.toLocaleString("en-IN", { minimumFractionDigits: paise ? 2 : 0, maximumFractionDigits: 2 });
}

export const sumRs = (records) => (records || []).reduce((s, r) => s + (Number(r.amountRs) || 0), 0);

/** yyyy-mm-dd in the farmer's own timezone (toISOString would give the UTC day). */
export function dayValue(value = new Date()) {
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A picked day as an ISO time: now for today, midday for past days. */
export function dayToIso(day) {
  if (day === dayValue()) return new Date().toISOString();
  return new Date(`${day}T12:00:00`).toISOString();
}

// Text starting with = + - @ would run as a formula in Excel.
function csvCell(value) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows) {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

/** Save text as a file on the farmer's device. */
export function downloadText(filename, text, type = "text/csv") {
  // The BOM makes Excel read ₹ and Hindi/Gujarati text correctly.
  const blob = new Blob([type === "text/csv" ? "\ufeff" + text : text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
