-- One-time upload URLs minted by MCP's create_upload (docs/specs/platform/mcp-upload-handoff.md).
--
-- `id` is the SHA-256 of the secret in the URL, as for sessions and site_grants: the URL exists in
-- the agent's context and nowhere else. The holder is a session or a token; both are null only
-- under `auth: 'open'`. The PUT re-reads the holder, so revoking it ends the URL. No foreign keys,
-- following site_grants (0011): a row whose holder is gone is refused by the holder read, and
-- folio.sweepAuth deletes expired rows. A PUT deletes its row to claim it.
create table upload_tickets (
  id         text primary key,
  session_id text,
  token_id   text,
  site_id    text not null,
  filename   text not null,
  -- the raw `access` argument as text (what `?access=` would carry), re-parsed at the PUT
  access     text,
  -- declared byte count; the PUT must match it exactly when present
  size       integer,
  created_at integer not null,
  expires_at integer not null,
  check (session_id is null or token_id is null)
);
create index upload_tickets_expiry on upload_tickets (expires_at);
