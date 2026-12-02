// Link from the filters chosen on the site to the matching file in the static data service.
// The service names each file after its filters: api/v1/view/<key>/<key>/<key>.json, where a key is
// <field>.<value> and the keys are in ASCII order. A file exists for one filter, any two, and for
// three when enough cases match, so the link is only shown once the file has been found.
import { useEffect, useState } from 'react';
import type { Filters } from './store';

const slug = (v: string) => v.toLowerCase().normalize('NFKD').replace(/[^a-z0-9._]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'blank';

export function viewAddress(f: Filters): string | null {
  if (f.q || f.from || f.to) return null; // free-text search and date ranges have no file
  const entries = Object.entries(f.sel);
  if (!entries.length || entries.length > 3) return null;
  if (entries.some(([, vals]) => vals.length !== 1)) return null; // "either of two values" has no single file
  const keys = entries.map(([field, vals]) => `${field}.${slug(vals[0])}`).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `api/v1/view/${keys.join('/')}.json`;
}

export function DataFileLink({ filters, count }: { filters: Filters; count: number }) {
  const address = viewAddress(filters);
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    setFound(null);
    if (!address) return;
    let dead = false;
    fetch(address).then((r) => (r.ok ? r.json() : null)).then((j) => { if (!dead && j && j.count === count) setFound(address); }).catch(() => {});
    return () => { dead = true; };
  }, [address, count]);
  if (!found) return null;
  return <a className="chip" href={found} target="_blank" rel="noreferrer" title="The same answer as a plain data file, for AI tools and scripts. Its address is built from the filters you chose.">This view as a data file</a>;
}
