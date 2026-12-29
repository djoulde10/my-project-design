// Proxy (procuration) rules of a session, mirrored from the database trigger `enforce_proxy_rules`
// so the screen only offers choices the database accepts.

export interface AttendeeRow {
  member_id: string;
  is_present: boolean | null;
  proxy_member_id: string | null;
}

/** Members who may carry the proxy of `giverId`: attendees who gave none themselves and carry none yet. */
export function eligibleProxyHolders(rows: AttendeeRow[], giverId: string): string[] {
  const carriers = new Set(rows.filter((r) => r.proxy_member_id && r.member_id !== giverId).map((r) => r.proxy_member_id as string));
  return rows
    .filter((r) => r.member_id !== giverId && !r.proxy_member_id && !carriers.has(r.member_id))
    .map((r) => r.member_id);
}

/** A member who carries someone's proxy cannot hand over their own. */
export const carriesProxy = (rows: AttendeeRow[], memberId: string) => rows.some((r) => r.proxy_member_id === memberId);

export interface ProxySummary {
  present: number;
  /** Absent members whose proxy holder is present: their vote is cast. */
  represented: number;
  absent: number;
  votes: number;
  /** Votes each present member casts: their own plus the proxy they carry. */
  votesByMember: Record<string, number>;
}

export function proxySummary(rows: AttendeeRow[]): ProxySummary {
  const presentIds = new Set(rows.filter((r) => r.is_present).map((r) => r.member_id));
  const votesByMember: Record<string, number> = {};
  presentIds.forEach((id) => { votesByMember[id] = 1; });
  let represented = 0;
  for (const row of rows) {
    if (row.is_present || !row.proxy_member_id || !presentIds.has(row.proxy_member_id)) continue;
    represented++;
    votesByMember[row.proxy_member_id]++;
  }
  const present = presentIds.size;
  return { present, represented, absent: rows.length - present - represented, votes: present + represented, votesByMember };
}
