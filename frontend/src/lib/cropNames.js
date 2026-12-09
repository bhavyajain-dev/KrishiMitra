// Readable crop names for labels: "ChickPea" -> "Chickpea", "MungBean" ->
// "Mung bean". Mirrors pretty_crop_name() in the backend; values sent to the
// API stay unchanged.
const SPECIAL = {
  chickpea: "Chickpea",
  mungbean: "Mung bean",
  uradbean: "Urad bean",
  kidneybeans: "Kidney beans",
  pigeonpeas: "Pigeon pea",
  pigeonpea: "Pigeon pea",
  mothbeans: "Moth bean",
};

export function prettyCropName(name) {
  const raw = String(name ?? "").trim();
  const key = raw.toLowerCase().replace(/\s+/g, "");
  if (SPECIAL[key]) return SPECIAL[key];
  if (!raw.includes(" ") && /[a-z][A-Z]/.test(raw)) {
    const words = raw.split(/(?<=[a-z])(?=[A-Z])/);
    return [words[0], ...words.slice(1).map((w) => w.toLowerCase())].join(" ");
  }
  return raw;
}
