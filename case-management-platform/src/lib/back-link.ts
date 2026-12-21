// Keeps track of the list a client was opened from, so "back" returns there.
// Today that is a care coordinator's Home seen by a supervisor (/team/<id>): links from it carry
// ?from=<case manager's user id>, and the client page and its sub-pages pass it along.

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The `from` value if it is a well-formed user id, otherwise null. */
export function parseFrom(value: unknown): string | null {
  return typeof value === "string" && USER_ID.test(value) ? value : null;
}

/** Adds ?from=… to an app link (before any #fragment). Returns the link unchanged when there is no `from`. */
export function withFrom(href: string, from: string | null | undefined): string {
  if (!from) return href;
  const hashAt = href.indexOf("#");
  const path = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : href.slice(hashAt);
  return `${path}${path.includes("?") ? "&" : "?"}from=${encodeURIComponent(from)}${hash}`;
}
