import { listBookCategories } from "@nivasgo/api-client";
import { errorMessage, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { addEntryAction } from "@/app/owner/book/actions";
import { BookEntryForm } from "@/components/owner/BookEntryForm";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, PageHeader, btn } from "@/components/owner/ui";
import { categoryText, todayIst } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "book.addExpense"), robots: { index: false, follow: false } };
}

/** Add expense / Add income (docs/adr/0032 §1). Owners and wardens. */
export default async function AddBookEntryPage({
  searchParams,
}: {
  searchParams: Promise<{ direction?: string; error?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/book/add");
  if (!ctx.canManage) redirect("/owner/beds");
  const sp = await searchParams;
  const direction = sp.direction === "in" ? "in" : "out";
  const p = ctx.property;
  const operatorId = p?.operator_id ?? "";
  const { data: categories } = await listBookCategories({
    client: await sessionClient(WEB_SESSION),
    headers: operatorId ? { "x-operator-id": operatorId } : undefined,
  });
  const options = (categories ?? [])
    .filter((c) => c.direction === direction && !c.hidden)
    .map((c) => ({ id: c.id, label: categoryText(locale, c.key, c.name) }));
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const title = t(locale, direction === "out" ? "book.addExpense" : "book.addIncome");

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader
        title={title}
        sub={p?.name}
        actions={
          <Link href="/owner/book" className={btn.secondary}>
            {t(locale, "book.title")}
          </Link>
        }
      />
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      {!p ? (
        <Alert tone="info">{t(locale, "book.form.noProperty")}</Alert>
      ) : !categories ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <Card>
          <BookEntryForm
            locale={locale}
            direction={direction}
            action={addEntryAction.bind(null, operatorId)}
            properties={ctx.properties.map((x) => ({ id: x.id, name: x.name }))}
            propertyId={p.id}
            categories={options}
            today={todayIst()}
          />
        </Card>
      )}
    </OwnerShell>
  );
}
