import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTranslator, setLanguage } from "../i18n";

const dict = {
  "Save": "सहेजें",
  "Dec": "दिस॰",
  "Wheat": "गेहूँ",
  "{} of {} done": "{2} में से {1} पूरे",
  "Dropped {} plan{}.": "{1} योजना हटाई गई।",
  "Next: {} ({})": "अगला: {} ({})",
};
const t = makeTranslator(dict);

describe("translator", () => {
  it("translates whole texts and keeps the spaces around them", () => {
    expect(t("Save")).toBe("सहेजें");
    expect(t("  Save ")).toBe("  सहेजें ");
  });
  it("fills in values, also in another order", () => {
    expect(t("3 of 12 done")).toBe("12 में से 3 पूरे");
    expect(t("Next: Wheat (25 Dec)")).toBe("अगला: गेहूँ (25 दिस॰)");
  });
  it("handles the plural s being there or not", () => {
    expect(t("Dropped 1 plan.")).toBe("1 योजना हटाई गई।");
    expect(t("Dropped 2 plans.")).toBe("2 योजना हटाई गई।");
  });
  it("translates the known parts of a joined line", () => {
    expect(t("Wheat · Nashik · 5 Dec 2026")).toBe("गेहूँ · Nashik · 5 दिस॰ 2026");
  });
  it("translates a paragraph sentence by sentence", () => {
    const tr = makeTranslator({ "{} likes pH {}.": "{} को pH {} पसंद है।", "Needs water.": "पानी चाहिए।", "Wheat": "गेहूँ" });
    expect(tr("Wheat likes pH 6.5. Needs water.")).toBe("गेहूँ को pH 6.5 पसंद है। पानी चाहिए।");
  });
  it("leaves names and unknown text alone", () => {
    expect(t("Shanti Farm")).toBe("Shanti Farm");
    expect(t("₹2,500")).toBe("₹2,500");
  });
});

describe("page translation", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  beforeEach(() => {
    const store = {};
    vi.stubGlobal("localStorage", { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } });
  });
  afterEach(async () => { await setLanguage("en"); vi.unstubAllGlobals(); });

  it("follows React's changes and returns to exact English", async () => {
    const hi = JSON.parse(fs.readFileSync("src/locales/hi.json", "utf8"));
    const p = document.createElement("p");
    const parts = ["3", " of ", "12", " done"].map((s) => document.createTextNode(s));
    p.append(...parts);
    document.body.replaceChildren(p);

    await setLanguage("hi");
    expect(p.textContent).toBe(makeTranslator(hi)("3 of 12 done"));
    expect(p.textContent).not.toBe("3 of 12 done");

    parts[0].data = "4"; // React updates only the number
    await settle();
    expect(p.textContent).toBe(makeTranslator(hi)("4 of 12 done"));

    await setLanguage("en");
    expect(parts.map((n) => n.data)).toEqual(["4", " of ", "12", " done"]);
  });

  it("does not touch text marked as the farmer's own", async () => {
    document.body.innerHTML = "<p data-no-translate>Save</p><button>Save</button>";
    await setLanguage("hi");
    expect(document.querySelector("p").textContent).toBe("Save");
    expect(document.querySelector("button").textContent).not.toBe("Save");
  });
});

describe.each(["hi", "gu", "mr"])("%s.json", (code) => {
  const words = JSON.parse(fs.readFileSync(`src/locales/${code}.json`, "utf8"));
  const values = (s) => (s.match(/\{\}/g) || []).length;

  it("has every value of the English sentence in place", () => {
    const wrong = Object.entries(words).filter(([en, text]) => {
      const numbered = [...text.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]));
      if (!text.trim()) return true;
      if (numbered.length) return values(text) > 0 || Math.max(...numbered) > values(en);
      return values(text) !== values(en);
    });
    expect(wrong).toEqual([]);
  });
});
