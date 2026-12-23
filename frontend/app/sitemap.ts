import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import {
  PRIVATE_ROUTE_PREFIXES,
  PUBLIC_ROUTE_MANIFEST,
} from "@/lib/public-route-manifest";
import { getSiteBaseUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";

function isPrivateRoute(path: string): boolean {
  return PRIVATE_ROUTE_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = getSiteBaseUrl(await headers());

  return PUBLIC_ROUTE_MANIFEST.filter(({ path }) => !isPrivateRoute(path)).map(
    ({ path, lastModified, changeFrequency, priority }) => ({
      url: `${baseUrl}${path}`,
      lastModified,
      changeFrequency,
      priority,
    }),
  );
}
