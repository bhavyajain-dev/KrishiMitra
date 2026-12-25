import { Languages } from "lucide-react";
import { LANGUAGES, pickLanguage, useLanguage } from "@/lib/i18n";

/** Small language menu for visitors who are not signed in. */
export function LanguagePicker() {
  const language = useLanguage();
  return (
    <label className="relative flex h-8 items-center rounded-xl border sm:h-9 border-border text-xs font-medium text-foreground transition-colors hover:border-primary/40">
      <Languages className="pointer-events-none absolute left-2 h-4 w-4 sm:left-2.5 text-muted-foreground" />
      <span className="sr-only">Language</span>
      <select
        data-no-translate
        value={language}
        onChange={(e) => pickLanguage(e.target.value)}
        className="h-full w-8 cursor-pointer appearance-none rounded-xl bg-transparent pl-8 text-transparent outline-none focus-visible:ring-1 focus-visible:ring-primary/50 sm:w-auto sm:pr-3 sm:text-foreground"
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} lang={l.code} className="bg-background text-foreground">
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}
