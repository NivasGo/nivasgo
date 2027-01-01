import { COMPANY, indiaYear } from "@nivasgo/i18n";
import { useLocale } from "@/locale";
import { Txt } from "@/ui";

/** "© <year> NivasGo. Operated by <company>." at the end of the Account screens (tenant and owner). */
export function LegalFooter() {
  const { tr } = useLocale();
  return (
    <Txt size="small" tone="muted" testID="legal-footer">
      {tr("footer.copyright", { year: indiaYear(), company: COMPANY.legalName })}
    </Txt>
  );
}
