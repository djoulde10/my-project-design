# Database rules kept in migrations

- Creation times, authors and usage times are stamped by database triggers for signed-in callers, so no record can be backdated or signed for someone else.
- Final stages (session order, validated minute, settled resolution, closed conflict, reviewed approval) are one-way in triggers, so direct requests cannot reopen them.
- Child rows never show more than their parent: `enforce_same_company_refs` checks references, and restrictive read policies (`can_see_unpublished`) hide unpublished sessions and minutes and what hangs from them.
- A stored document file is readable only with its `documents` row (`session_document_readable`), whose `file_path` never changes.
