import { SeoPage, seoMetadata } from "@/app/pg/seo";

type P = { params: Promise<{ city: string; locality: string; audience: string }> };

export async function generateMetadata({ params }: P) {
  return seoMetadata(await params);
}

export default async function AudiencePage({ params }: P) {
  return <SeoPage params={await params} />;
}
