import { SeoPage, seoMetadata } from "@/app/pg/seo";

// /places/{city}: every kind of place (see app/pg/seo.tsx).
type P = { params: Promise<{ city: string }> };

export async function generateMetadata({ params }: P) {
  return seoMetadata({ ...(await params), kind: "all" });
}

export default async function Page({ params }: P) {
  return <SeoPage params={{ ...(await params), kind: "all" }} />;
}
