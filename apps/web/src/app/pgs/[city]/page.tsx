import { SeoPage, seoMetadata } from "@/app/pg/seo";

// /pgs/{city}: type page (pg) (see app/pg/seo.tsx).
type P = { params: Promise<{ city: string }> };

export async function generateMetadata({ params }: P) {
  return seoMetadata({ ...(await params), kind: "pg" });
}

export default async function Page({ params }: P) {
  return <SeoPage params={{ ...(await params), kind: "pg" }} />;
}
