import { loadDirectory } from "@/mobile/src/shared/contactPicker";
import { useEffect, useState } from "react";
import type { Person } from "@/lib/types";

export function usePeopleSearch(q: string, directory = false, includeShops = false) {
  const query = directory ? "" : q.trim();
  const [result, setResult] = useState<{ query: string; people: Person[]; failed: boolean } | null>(null);
  useEffect(() => {
    if (!directory && !query) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      let people: Person[] = [];
      let failed = false;
      try {
        if (directory) {
          people = await loadDirectory(offset => fetch(`/api/people/directory?offset=${offset}`, { cache: "no-store", signal: controller.signal }), controller.signal);
        } else {
          const response = await fetch(`/api/people/search?q=${encodeURIComponent(query)}${includeShops ? "&shops=1" : ""}`, { cache: "no-store", signal: controller.signal });
          if (response.ok) people = (await response.json()).people ?? [];
        }
      } catch { failed = true; }
      if (!controller.signal.aborted) setResult({ query, people, failed });
    }, directory ? 0 : 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, directory, includeShops]);
  const found = (directory || query) && result?.query === query ? result.people : null;
  return { found, searching: (directory || !!query) && found === null, failed: !!result?.failed && found !== null };
}
