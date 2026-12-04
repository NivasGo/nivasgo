import { SeoPage, seoMetadata } from "@/app/pg/seo";

// /student-housing/{city}: type page (student_housing) (see app/pg/seo.tsx).
type P = { params: Promise<{ city: string }> };

export async function generateMetadata({ params }: P) {
  return seoMetadata({ ...(await params), kind: "student_housing" });
}

export default async function Page({ params }: P) {
  return <SeoPage params={{ ...(await params), kind: "student_housing" }} />;
}
