"use client";

import useSWR, { useSWRConfig } from "swr";
import { ApiError, apiRequest } from "@/components/amara-ui";
import { useCompanionSpace } from "@/components/companion-space";
import { useMembership } from "@/components/membership-provider";

export function useConsoleKey(path: string) {
  const { profiles } = useCompanionSpace();
  const { tier } = useMembership();
  if (!profiles) return null;
  const id = profiles.activeCompanionId;
  const url = id ? path + (path.includes("?") ? "&" : "?") + "companion_id=" + encodeURIComponent(id) : path;
  return [url, tier] as const;
}

// Console keys are [URL, tier]. Evict unmounted pages too, so navigating
// back after a withdrawal never paints the previous data before revalidation.
export function useInvalidateMemoryViews() {
  const { mutate } = useSWRConfig();
  return (includeMemories = true) => mutate((key) => {
    const url = Array.isArray(key) ? key[0] : key;
    if (typeof url !== "string") return false;
    const path = url.split("?")[0];
    return (includeMemories && path === "/api/memories") ||
      ["/api/app/home", "/api/people", "/api/insights", "/api/moments"].includes(path);
  }, undefined, { revalidate: true });
}

export function useConsoleQuery<T>(path: string) {
  const key = useConsoleKey(path);
  const query = useSWR<T>(key, ([url]: readonly [string, string]) => apiRequest<T>(url));
  const denied = query.error instanceof ApiError && [401, 403, 404].includes(query.error.status);
  const data = denied ? undefined : query.data;
  return { ...query, data, loading: !data && query.isLoading, errorMessage: !data && query.error ? query.error.message : "" };
}
