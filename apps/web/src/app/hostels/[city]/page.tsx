import { SeoPage, seoMetadata } from "@/app/pg/seo";

// /hostels/{city}: type page (hostel) (see app/pg/seo.tsx).
type P = { params: Promise<{ city: string }> };

export async function generateMetadata({ params }: P) {
  return seoMetadata({ ...(await params), kind: "hostel" });
}

export default async function Page({ params }: P) {
  return <SeoPage params={{ ...(await params), kind: "hostel" }} />;
}
