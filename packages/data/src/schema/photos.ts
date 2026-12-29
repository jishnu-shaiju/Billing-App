import { STAMPS, type SchemaPart } from './part'

/* Small pictures kept inside the shop's data, so a backup carries them: a product, the shop's logo, a supplier's bill. */
export const PHOTOS_PART: SchemaPart = {
  tables: ['photos'],
  sql: `
-- Pictures ------------------------------------------------------------------

-- One picture of one thing. A new picture of the same thing replaces the old one (the old row is soft-deleted).
CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  -- product, shop (the logo; owner_id is 'logo'), purchase (the supplier's bill)
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('product', 'shop', 'purchase')),
  owner_id TEXT NOT NULL,
  -- image/jpeg or image/png
  mime TEXT NOT NULL,
  -- The picture, base64. Made small on the phone before it is kept.
  data TEXT NOT NULL,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  ${STAMPS}
);
CREATE INDEX photos_owner ON photos (owner_kind, owner_id, deleted_at);
`,
}
