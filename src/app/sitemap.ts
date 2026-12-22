import type { MetadataRoute } from "next";
import { loadHotels } from "@/lib/data";
import { SITE_URL } from "@/lib/site";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  let hotels: Awaited<ReturnType<typeof loadHotels>> = [];
  try {
    hotels = await loadHotels();
  } catch (error) {
    console.error("[sitemap] catalog unavailable:", error);
  }

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, changeFrequency: "daily", priority: 1 },
    { url: `${SITE_URL}/help`, changeFrequency: "monthly", priority: 0.4 },
    { url: `${SITE_URL}/legal/privacy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/legal/terms`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/legal/cookies`, changeFrequency: "yearly", priority: 0.2 },
  ];

  return [
    ...staticRoutes,
    ...hotels.map((hotel) => ({
      url: `${SITE_URL}/hotel/${hotel.slug}`,
      changeFrequency: "weekly" as const,
      priority: 0.8,
    })),
  ];
}
