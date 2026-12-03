import { SeoPage, seoMetadata } from "@/app/pg/seo";

// /co-living/{city}: type page (coliving) (see app/pg/seo.tsx).
type P = { params: Promise<{ city: string }> };

export async function generateMetadata({ params }: P) {
  return seoMetadata({ ...(await params), kind: "coliving" });
}

export default async function Page({ params }: P) {
  return <SeoPage params={{ ...(await params), kind: "coliving" }} />;
}
