import { listBookCategories, type BookCategory } from "@nivasgo/api-client";
import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { addCategoryAction, toggleCategoryAction } from "@/app/owner/book/actions";
import { Select } from "@/components/ui/Select";
import { BookNav } from "@/components/owner/BookNav";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { categoryText } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "book.categories.title"), robots: { index: false, follow: false } };
}

function Chips({ locale, items }: { locale: Locale; items: BookCategory[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((c) => (
        <li key={c.id} className="rounded-chip bg-surface-subtle px-3 py-1 text-small">
          {categoryText(locale, c.key, c.name)}
        </li>
      ))}
    </ul>
  );
}

/** Categories (docs/adr/0032 §1): built-ins (translated) and the owner's own, which can be hidden. Owners only. */
export default async function BookCategoriesPage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string; error?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/book/categories");
  if (!ctx.isOwner) redirect("/owner/book");
  const sp = await searchParams;
  const operatorId = ctx.property?.operator_id ?? "";
  const { data } = await listBookCategories({
    client: await sessionClient(WEB_SESSION),
    headers: operatorId ? { "x-operator-id": operatorId } : undefined,
  });
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const groups = [
    { direction: "out" as const, title: t(locale, "book.categories.expense") },
    { direction: "in" as const, title: t(locale, "book.categories.income") },
  ];

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader title={t(locale, "book.categories.title")} />
      {sp.done && <Alert tone="ok">{t(locale, "app.saved")}</Alert>}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      <BookNav locale={locale} active="categories" isOwner={ctx.isOwner} />
      {!data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <p className="text-ink-muted">{t(locale, "book.categories.help")}</p>
          {groups.map((g) => {
            const own = data.filter((c) => c.direction === g.direction && c.own);
            return (
              <Card key={g.direction} title={g.title}>
                <h3 className="text-small font-semibold text-ink-muted">
                  {t(locale, "book.categories.builtIn")}
                </h3>
                <Chips
                  locale={locale}
                  items={data.filter((c) => c.direction === g.direction && !c.own)}
                />
                <h3 className="text-small font-semibold text-ink-muted">
                  {t(locale, "book.categories.yours")}
                </h3>
                {own.length === 0 ? (
                  <p className="text-ink-muted">{t(locale, "book.categories.noneYours")}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-line">
                    {own.map((c) => (
                      <li
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <span className="flex items-center gap-2 break-words">
                          {c.name}
                          {c.hidden && (
                            <StatusPill tone="neutral">
                              {t(locale, "book.categories.hidden")}
                            </StatusPill>
                          )}
                        </span>
                        <form action={toggleCategoryAction.bind(null, operatorId, c.id, !c.hidden)}>
                          <button type="submit" className={btn.secondary}>
                            {t(locale, c.hidden ? "book.categories.show" : "book.categories.hide")}
                          </button>
                        </form>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            );
          })}
          <Card title={t(locale, "book.categories.add")}>
            <form
              action={addCategoryAction.bind(null, operatorId)}
              className="flex flex-wrap items-end gap-3"
            >
              <label className="flex min-w-56 flex-1 flex-col gap-1">
                <span className="font-medium">{t(locale, "book.categories.name")}</span>
                <input name="name" required minLength={2} maxLength={40} className={input} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-medium">{t(locale, "book.categories.kind")}</span>
                <Select
                  name="direction"
                  className={input}
                  locale={locale}
                  label={t(locale, "book.categories.kind")}
                  options={[
                    { value: "out", label: t(locale, "book.categories.expense") },
                    { value: "in", label: t(locale, "book.categories.income") },
                  ]}
                />
              </label>
              <button type="submit" className={btn.primary}>
                {t(locale, "book.categories.add")}
              </button>
            </form>
          </Card>
        </>
      )}
    </OwnerShell>
  );
}
