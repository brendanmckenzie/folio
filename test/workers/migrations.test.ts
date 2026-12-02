import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { compareMigrationFilenames, splitSqlStatements } from "./sql-split";

/**
 * What `migrations/` actually produced, asserted against the live database the
 * pool built by applying the real directory (see apply-schema.ts).
 *
 * **Organised by table, not by migration.** It used to be by migration number,
 * because there were ten of them and the load-bearing one rebuilt `stories` — so
 * "did 0007 accidentally rebuild it again" was a real question with a real answer.
 * `0001_init.sql` collapsed the series (`docs/specs/foundation/pagination.md`
 * decision 10), so that question is gone and the tests that asked it went with
 * it. What survives is everything about the *shape*, which is what any future
 * migration has to keep passing.
 *
 * Deliberately reads `sqlite_master` and `pragma table_info` rather than
 * exercising the server: the point is the structure, not any code path over it.
 */

interface ColumnInfo {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

const columnsOf = async (table: string): Promise<ColumnInfo[]> => {
  const { results } = await env.DB.prepare("select * from pragma_table_info(?)")
    .bind(table)
    .all<ColumnInfo>();
  return results;
};

const indexesOf = async (table: string): Promise<string[]> => {
  const { results } = await env.DB.prepare(
    `select name from sqlite_master
     where type = 'index' and tbl_name = ? and name not like 'sqlite_%'
     order by name`,
  )
    .bind(table)
    .all<{ name: string }>();
  return results.map((r) => r.name);
};

const indexSql = async (name: string): Promise<string> => {
  const row = await env.DB.prepare("select sql from sqlite_master where name = ?")
    .bind(name)
    .first<{ sql: string }>();
  return row?.sql ?? "";
};

const columns = () => columnsOf("stories");
const indexNames = () => indexesOf("stories");

beforeEach(async () => {
  await env.DB.prepare("delete from stories").run();
});

describe("stories", () => {
  it("has every column, in order", async () => {
    expect((await columns()).map((c) => c.name)).toEqual([
      "id",
      "type",
      "parent_id",
      "slug",
      "path",
      "ord",
      "title",
      "published_doc",
      "published_at",
      "created_at",
      "updated_at",
      "unpublished_at",
      "unpublished_by",
      "draft_sync_id",
      "draft_updated_at",
      "published_sync_id",
      "schema_id",
      "title_i18n",
      // 0011: the owning scope, and fork provenance. Added by `alter`, so last.
      "site_id",
      "forked_from",
      // 0015: the draft's root scalars as JSON, for the Data table.
      "draft_data",
    ]);
  });

  it("adds `draft_data` as a nullable text column with no default (0015)", async () => {
    const byName = new Map((await columns()).map((c) => [c.name, c]));
    expect(byName.get("draft_data")?.type).toBe("TEXT");
    expect(byName.get("draft_data")?.notnull).toBe(0);
    expect(byName.get("draft_data")?.dflt_value).toBeNull();
  });

  it("defaults `site_id` to the default site and leaves `forked_from` null", async () => {
    const byName = new Map((await columns()).map((c) => [c.name, c]));
    expect(byName.get("site_id")?.notnull).toBe(1);
    expect(byName.get("site_id")?.dflt_value).toBe("'default'");
    expect(byName.get("forked_from")?.notnull).toBe(0);
    expect(byName.get("forked_from")?.dflt_value).toBeNull();
  });

  it("keeps `path` nullable, which is what takes an unrouted document out of the URL namespace", async () => {
    const byName = new Map((await columns()).map((c) => [c.name, c]));

    expect(byName.get("path")?.notnull).toBe(0);
    expect(byName.get("slug")?.notnull).toBe(1);
    expect(byName.get("ord")?.notnull).toBe(1);
    expect(byName.get("title")?.notnull).toBe(1);
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("unpublished_at")?.notnull).toBe(0);
    expect(byName.get("unpublished_by")?.notnull).toBe(0);
  });

  it('defaults both watermarks to 0, so an untouched row reads "nothing changed"', async () => {
    const byName = new Map((await columns()).map((c) => [c.name, c]));
    expect(byName.get("draft_sync_id")?.dflt_value).toBe("0");
    expect(byName.get("published_sync_id")?.dflt_value).toBe("0");
    expect(byName.get("draft_updated_at")?.dflt_value).toBeNull();

    // Proven, not just read off the schema: an insert naming none of the three.
    await env.DB.prepare(
      `insert into stories (id, parent_id, slug, path, ord, title) values (?, null, ?, ?, ?, ?)`,
    )
      .bind("sty_defaults", "d", "d", "a0", "Defaults")
      .run();
    const row = await env.DB.prepare(
      "select type, draft_sync_id, published_sync_id, draft_updated_at from stories where id = ?",
    )
      .bind("sty_defaults")
      .first<{
        type: string;
        draft_sync_id: number;
        published_sync_id: number;
        draft_updated_at: number | null;
      }>();
    expect(row).toEqual({
      // `type` defaults to 'page', which is what `root: 'page'` sugar expands to.
      type: "page",
      draft_sync_id: 0,
      published_sync_id: 0,
      draft_updated_at: null,
    });
  });

  it('keeps `schema_id` nullable with no default, because null means "before the first migration"', async () => {
    // A `default ''` would make every row read as having had a migration whose id
    // sorts before everything, so `pendingFor` would hand back nothing and the
    // whole feature would no-op on exactly the rows it exists for.
    const col = (await columns()).find((c) => c.name === "schema_id");
    expect(col?.notnull).toBe(0);
    expect(col?.dflt_value).toBeNull();

    await env.DB.prepare(
      `insert into stories (id, type, parent_id, slug, path, ord, title)
       values ('sty_nomig', 'page', null, 'pre', 'pre', 'a0', 'Pre')`,
    ).run();
    const row = await env.DB.prepare("select schema_id from stories where id = ?")
      .bind("sty_nomig")
      .first<{ schema_id: string | null }>();
    expect(row?.schema_id).toBeNull();
  });

  it("has exactly these seven indexes", async () => {
    expect(await indexNames()).toEqual([
      "stories_edited",
      "stories_parent_ord",
      "stories_parent_slug",
      "stories_path",
      "stories_title",
      "stories_type",
      "stories_type_slug",
    ]);
  });

  it("does NOT have `stories_draft_updated`, which nothing ever read", async () => {
    // Added by the old `0005`, carried through `0006`'s rebuild, and never once
    // ordered by: the only references to that column in `src/` are a write in
    // `story-do.ts` and a projection in `stories.ts`. It cost every story write
    // for nothing, and it indexes the wrong expression for the query that now
    // wants it — `stories_edited` below is the right one.
    //
    // Asserted as an absence so nobody restores it by copying an old migration.
    expect(await indexNames()).not.toContain("stories_draft_updated");
  });

  it("makes the two page-namespace indexes partial on `path is not null`", async () => {
    expect(await indexSql("stories_path")).toMatch(/where path is not null/i);
    expect(await indexSql("stories_parent_slug")).toMatch(/where path is not null/i);
    // The coalesce is load-bearing: SQLite treats every NULL in a unique index as
    // distinct, so top-level siblings would never collide without it.
    expect(await indexSql("stories_parent_slug")).toMatch(/coalesce\(parent_id, ''\)/i);
  });

  /**
   * 0011 re-keyed every one of the seven with the site leading. Pinned by `sql`,
   * column list and all: two sites can each have `about` only because the site is
   * *in* the unique key, and a lookup filtered by site reaches the index only
   * because it leads.
   */
  it("leads every index with `site_id`", async () => {
    const shape = (sql: string) => sql.replace(/\s+/g, " ").replace(/^.* on stories /i, "");
    expect(shape(await indexSql("stories_path"))).toBe("(site_id, path) where path is not null");
    expect(shape(await indexSql("stories_parent_slug"))).toBe(
      "(site_id, coalesce(parent_id, ''), slug) where path is not null",
    );
    expect(shape(await indexSql("stories_type_slug"))).toBe(
      "(site_id, type, slug) where path is null",
    );
    expect(shape(await indexSql("stories_parent_ord"))).toBe("(site_id, parent_id, ord)");
    expect(shape(await indexSql("stories_type"))).toBe("(site_id, type, ord)");
    expect(shape(await indexSql("stories_edited"))).toBe(
      "(site_id, coalesce(draft_updated_at, updated_at) desc, id desc)",
    );
    expect(shape(await indexSql("stories_title"))).toBe("(site_id, title, id)");
  });
});

/**
 * `stories_edited` and the reason it is an expression index.
 *
 * "Last edited" is `coalesce(draft_updated_at, updated_at)`, because
 * `draft_updated_at` is null until a document's first debounced write. The two
 * tests below are the same query ordered two ways, and the second one is the bug
 * this index exists to make impossible to reach for.
 */
describe("stories_edited", () => {
  beforeEach(async () => {
    const insert = (id: string, draftUpdated: number | null, updated: number) =>
      env.DB.prepare(
        `insert into stories (id, type, parent_id, slug, path, ord, title, created_at, updated_at, draft_updated_at)
         values (?, 'page', null, ?, ?, 'a0', ?, ?, ?, ?)`,
      )
        .bind(id, id, id, id, updated, updated, draftUpdated)
        .run();

    // Created just now, never opened, so its draft watermark is null.
    await insert("fresh", null, 5000);
    // Edited long ago, so it has one.
    await insert("stale", 1000, 1000);
  });

  it("indexes the coalesce, not the bare column", async () => {
    const sql = await indexSql("stories_edited");
    // With the site leading since 0011, and still the coalesce after it.
    expect(sql).toMatch(/\(\s*site_id\s*,\s*coalesce\(draft_updated_at,\s*updated_at\)\s+desc/i);
    // `id` is the tiebreak a keyset cursor over this order needs.
    expect(sql).toMatch(/id desc/i);
  });

  it("sorts a never-opened new page above one edited long ago", async () => {
    const { results } = await env.DB.prepare(
      `select id from stories order by coalesce(draft_updated_at, updated_at) desc, id desc`,
    ).all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(["fresh", "stale"]);
  });

  it("gets it exactly backwards when ordered by the bare column — the bug, pinned", async () => {
    // SQLite sorts NULLs last under `desc`, so a page created five minutes ago
    // lands at the bottom of a list called "last edited". Kept as a test rather
    // than a comment because it is the whole justification for the index above,
    // and it would otherwise look like a needless complication to a later reader.
    const { results } = await env.DB.prepare(
      `select id from stories order by draft_updated_at desc, id desc`,
    ).all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(["stale", "fresh"]);
  });
});

/**
 * The three slug namespaces the partial indexes create. Written with raw
 * statements on purpose: `createStory`'s `uniqueSlug` bumps a colliding slug
 * before it ever reaches D1, so the only way to observe what the *database*
 * refuses is to go around it — which is also exactly what an importer or a
 * hand-written fixup query does.
 */
describe("the three slug namespaces", () => {
  const insert = (
    id: string,
    type: string,
    parent: string | null,
    slug: string,
    path: string | null,
  ) =>
    env.DB.prepare(
      `insert into stories (id, type, parent_id, slug, path, ord, title) values (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, type, parent, slug, path, "a0", id)
      .run();

  it("refuses two routed rows at the same path", async () => {
    await insert("a", "page", null, "x", "x");
    await expect(insert("b", "page", null, "y", "x")).rejects.toThrow(/UNIQUE constraint failed/i);
  });

  it("refuses two top-level routed siblings sharing a slug, even at different paths", async () => {
    await insert("a", "page", null, "dup", "dup");
    // Only `stories_parent_slug`'s coalesce catches this: the paths differ.
    await expect(insert("b", "page", null, "dup", "elsewhere")).rejects.toThrow(
      /UNIQUE constraint failed/i,
    );
  });

  it("lets a page and a record share a slug: different namespaces entirely", async () => {
    await insert("page1", "page", null, "contact", "contact");
    await insert("rec1", "person", null, "contact", null);

    const { results } = await env.DB.prepare(
      "select id from stories where slug = 'contact' order by id",
    ).all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(["page1", "rec1"]);
  });

  it("refuses two unrouted rows of the same type sharing a slug", async () => {
    await insert("rec1", "person", null, "ada", null);
    await expect(insert("rec2", "person", null, "ada", null)).rejects.toThrow(
      /UNIQUE constraint failed/i,
    );
  });

  it("lets two unrouted rows of different types share a slug", async () => {
    await insert("rec1", "person", null, "ada", null);
    await insert("rec2", "office", null, "ada", null);

    const { results } = await env.DB.prepare(
      "select id from stories where slug = 'ada' order by id",
    ).all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(["rec1", "rec2"]);
  });

  it("lets two sites each hold the same path, the same top-level slug and the same record slug", async () => {
    // What 0011 is for. Each namespace is keyed by the site now, so all three
    // collisions above are collisions *within* a site only.
    const onSite = (id: string, site: string, type: string, slug: string, path: string | null) =>
      env.DB.prepare(
        `insert into stories (id, type, parent_id, slug, path, ord, title, site_id)
         values (?, ?, null, ?, ?, 'a0', ?, ?)`,
      )
        .bind(id, type, slug, path, id, site)
        .run();
    await onSite("a_root", "default", "page", "", "");
    await onSite("b_root", "alpha", "page", "", "");
    await onSite("a_about", "default", "page", "about", "about");
    await onSite("b_about", "alpha", "page", "about", "about");
    await onSite("a_ada", "default", "person", "ada", null);
    await onSite("b_ada", "alpha", "person", "ada", null);
    await expect(onSite("b_about2", "alpha", "page", "about", "about")).rejects.toThrow(
      /UNIQUE constraint failed/i,
    );
  });

  it("lets many unrouted rows coexist with a null path, which a plain unique index would not", async () => {
    await insert("r1", "person", null, "one", null);
    await insert("r2", "person", null, "two", null);
    await insert("r3", "person", null, "three", null);

    const row = await env.DB.prepare("select count(*) as n from stories where path is null").first<{
      n: number;
    }>();
    expect(row?.n).toBe(3);
  });
});

describe("versions", () => {
  it("has every column, and `schema_id` nullable with no default", async () => {
    expect((await columnsOf("versions")).map((c) => c.name)).toEqual([
      "id",
      "story_id",
      "kind",
      "label",
      "title",
      "actor",
      "doc",
      "created_at",
      "schema_id",
    ]);
    const col = (await columnsOf("versions")).find((c) => c.name === "schema_id");
    expect(col?.notnull).toBe(0);
    expect(col?.dflt_value).toBeNull();
  });

  it("constrains `kind` to publish or checkpoint", async () => {
    await expect(
      env.DB.prepare(
        `insert into versions (id, story_id, kind, title, doc, created_at)
         values ('ver_x', 'sty_x', 'unpublish', 'T', '{}', 1)`,
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);
  });

  it("indexes by story and recency, which is what the history panel reads", async () => {
    expect(await indexesOf("versions")).toEqual(["versions_story"]);
  });
});

describe("assets", () => {
  it("gained four indexes when 0002 refused to add them, and the measurement that reverses it", async () => {
    // `0002_asset_refs.sql` refused `filename` and `size` on the premise that an
    // asset table is bounded by what somebody uploaded by hand — adequate at a
    // few hundred rows. `docs/specs/content-model/media-library.md` decision 5 is
    // the measurement that reverses it: the library is expected to hold
    // thousands, and a scan-and-sort behind a debounced search box that also
    // drags a `count(*)` is exactly the cost `0002` said would need revisiting.
    //
    // This is an exact-equality assertion on purpose, the same way the one it
    // replaces was: widening `assets` again should fail this test until it is a
    // deliberate edit, not a reflex.
    expect(await indexesOf("assets")).toEqual([
      "assets_created",
      "assets_filename",
      "assets_folder",
      "assets_size",
      "assets_undescribed",
    ]);
  });

  it("does NOT index tags or `description` on `assets`", async () => {
    // The tag filter is served by `asset_taggings_tag`, on the join table where
    // it belongs — indexing `assets` itself for a tag would duplicate the join
    // table's job. And `description` search is a scan by decision 12: a leading
    // wildcard `LIKE` cannot use an index anyway. Asserted here, in addition to
    // the exact-equality list above, so a future column added to `assets` cannot
    // smuggle one of these two past just the count.
    const names = await indexesOf("assets");
    expect(names.some((n) => n.includes("tag"))).toBe(false);
    expect(names.some((n) => n.includes("description"))).toBe(false);
  });

  it("has every column, six of them new for filing, description and enrichment", async () => {
    expect((await columnsOf("assets")).map((c) => c.name)).toEqual([
      "id",
      "key",
      "filename",
      "content_type",
      "size",
      "width",
      "height",
      "alt",
      "created_at",
      "folder_id",
      "description",
      "alt_auto",
      "description_auto",
      "described_at",
      "describe_error",
      // 0011.
      "site_id",
      // 0019: own value (null inherits) and what the route reads (null is public).
      "access",
      "effective_access",
    ]);
    expect(await indexesOf("assets")).toContain("assets_created");
    expect(await indexSql("assets_created")).toMatch(/\(\s*site_id\s*,\s*created_at desc\s*\)/i);
    expect(await indexSql("assets_filename")).toMatch(/\(\s*site_id\s*,\s*filename\s*,\s*id\s*\)/i);
    expect(await indexSql("assets_size")).toMatch(/\(\s*site_id\s*,\s*size desc\s*,\s*id\s*\)/i);

    await env.DB.prepare(
      `insert into assets (id, key, filename, content_type, size, created_at)
       values ('ast_a', 'k/one.png', 'one.png', 'image/png', 1, 1)`,
    ).run();
    await expect(
      env.DB.prepare(
        `insert into assets (id, key, filename, content_type, size, created_at)
         values ('ast_b', 'k/one.png', 'one.png', 'image/png', 1, 1)`,
      ).run(),
    ).rejects.toThrow(/UNIQUE constraint failed/i);
    await env.DB.prepare("delete from assets").run();
  });
});

describe("asset_folders", () => {
  it("has every column, and no `ord`", async () => {
    expect((await columnsOf("asset_folders")).map((c) => c.name)).toEqual([
      "id",
      "parent_id",
      "name",
      "path",
      "created_at",
      // 0011's rebuild, which carried every column above and added this one.
      "site_id",
      // 0019.
      "access",
      "effective_access",
    ]);
    // Manual sibling ordering would break `path`'s depth-first-and-alphabetical
    // property (decision 3) and nobody orders folders by hand. Asserted as an
    // absence the way `stories_draft_updated` is.
    expect((await columnsOf("asset_folders")).map((c) => c.name)).not.toContain("ord");
  });

  it("indexes the tree render and the path, with the site leading the path", async () => {
    // `asset_folders_path` replaces the `unique` column constraint 0008 declared,
    // which SQLite cannot re-key in place: hence 0011's rebuild.
    expect(await indexesOf("asset_folders")).toEqual([
      "asset_folders_parent",
      "asset_folders_path",
    ]);
    expect(await indexSql("asset_folders_path")).toMatch(/unique index/i);
    expect(await indexSql("asset_folders_path")).toMatch(/\(\s*site_id\s*,\s*path\s*\)/i);
    expect(await indexSql("asset_folders_parent")).toMatch(/\(\s*parent_id\s*,\s*name\s*\)/i);
  });

  it("lets two sites each hold a folder at the same path", async () => {
    await env.DB.prepare(
      `insert into asset_folders (id, parent_id, name, path, created_at, site_id)
       values ('fld_a', null, 'Clients', 'clients', 1, 'default'),
              ('fld_b', null, 'Clients', 'clients', 1, 'alpha')`,
    ).run();
    await env.DB.prepare("delete from asset_folders").run();
  });

  it("refuses two siblings whose names slugify onto the same path", async () => {
    await env.DB.prepare(
      `insert into asset_folders (id, parent_id, name, path, created_at)
       values ('fld_a', null, 'Clients', 'clients', 1)`,
    ).run();
    await expect(
      env.DB.prepare(
        `insert into asset_folders (id, parent_id, name, path, created_at)
         values ('fld_b', null, 'CLIENTS', 'clients', 1)`,
      ).run(),
    ).rejects.toThrow(/UNIQUE constraint failed/i);
    await env.DB.prepare("delete from asset_folders").run();
  });
});

describe("asset_tags", () => {
  it("has every column, and no index on `name`", async () => {
    expect((await columnsOf("asset_tags")).map((c) => c.name)).toEqual([
      "id",
      "name",
      "slug",
      "created_at",
      // 0011's rebuild.
      "site_id",
    ]);
    // The vocabulary is hundreds of rows and the unique index on the slug serves
    // lookup — decision 5's absence list. 0011's rebuild turned 0008's `unique`
    // column constraint into this named index with the site leading, which is the
    // exact target `ensureTag`'s `on conflict (site_id, slug)` must name.
    expect(await indexesOf("asset_tags")).toEqual(["asset_tags_slug"]);
    expect(await indexSql("asset_tags_slug")).toMatch(/unique index/i);
    expect(await indexSql("asset_tags_slug")).toMatch(/\(\s*site_id\s*,\s*slug\s*\)/i);
  });

  it("is unique on `slug`, the tag identity, not on `name`", async () => {
    await env.DB.prepare(
      `insert into asset_tags (id, name, slug, created_at)
       values ('tag_a', 'Headshot', 'headshot', 1)`,
    ).run();
    await expect(
      env.DB.prepare(
        `insert into asset_tags (id, name, slug, created_at)
         values ('tag_b', 'headshot', 'headshot', 1)`,
      ).run(),
    ).rejects.toThrow(/UNIQUE constraint failed/i);
    await env.DB.prepare("delete from asset_tags").run();
  });
});

describe("asset_taggings", () => {
  it("has every column, and indexes the direction the screen filters in", async () => {
    expect((await columnsOf("asset_taggings")).map((c) => c.name)).toEqual(["asset_id", "tag_id"]);
    // The primary key (asset_id, tag_id) already serves "this asset's tags";
    // `asset_taggings_tag` serves "this tag's assets", the direction a tag
    // filter and the sidebar's per-tag counts actually read in.
    expect(await indexesOf("asset_taggings")).toEqual(["asset_taggings_tag"]);
  });
});

describe("redirects", () => {
  it("has every column and constrains status and source", async () => {
    expect((await columnsOf("redirects")).map((c) => c.name)).toEqual([
      "from_path",
      "to_path",
      "status",
      "source",
      "story_id",
      "created_at",
      // 0011's rebuild.
      "site_id",
    ]);
    expect(await indexesOf("redirects")).toEqual(["redirects_to"]);
    expect(await indexSql("redirects_to")).toMatch(/\(\s*site_id\s*,\s*to_path\s*\)/i);
    // The primary key is `(site_id, from_path)` since the rebuild: `pk` is the
    // column's position in it, and a single-column key would read 1 and 0.
    const byName = new Map((await columnsOf("redirects")).map((c) => [c.name, c]));
    expect(byName.get("site_id")?.pk).toBe(1);
    expect(byName.get("from_path")?.pk).toBe(2);

    await expect(
      env.DB.prepare(
        `insert into redirects (from_path, to_path, status, created_at) values ('a', 'b', 418, 1)`,
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);
    await expect(
      env.DB.prepare(
        `insert into redirects (from_path, to_path, source, created_at) values ('a', 'b', 'guess', 1)`,
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);
  });
});

/**
 * Identity. What is pinned is the shape the middleware and the Durable Object's
 * revocation check depend on: the hashed primary keys, the role constraint, and
 * the indexes that keep a per-request session lookup, the per-address link rate
 * limit and the user list from being table scans.
 */
describe("identity", () => {
  it("creates `users` with a unique email, a constrained role, and a created_at index", async () => {
    expect((await columnsOf("users")).map((c) => c.name)).toEqual([
      "id",
      "email",
      "name",
      "colour",
      "role",
      "provider",
      "created_at",
      "last_seen_at",
      // 0006: who decided the role — null for Folio, else the provider whose
      // claims placed it. `PATCH /api/users/:id` refuses `role` when it is set.
      "role_from",
    ]);
    const role = (await columnsOf("users")).find((c) => c.name === "role");
    expect(role?.dflt_value).toBe("'editor'");
    expect(role?.notnull).toBe(1);

    // `listUsers` orders by created_at and had no index for it before the
    // collapse (`pagination.md`'s schema delta).
    expect(await indexesOf("users")).toEqual(["users_created"]);

    await env.DB.prepare(
      "insert into users (id, email, name, role, created_at) values ('usr_a', 'a@x.com', 'A', 'admin', 1)",
    ).run();
    await expect(
      env.DB.prepare(
        "insert into users (id, email, name, role, created_at) values ('usr_b', 'a@x.com', 'B', 'editor', 1)",
      ).run(),
    ).rejects.toThrow(/UNIQUE constraint failed/i);
    await expect(
      env.DB.prepare(
        "insert into users (id, email, name, role, created_at) values ('usr_c', 'c@x.com', 'C', 'owner', 1)",
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);
    await env.DB.prepare("delete from users").run();
  });

  it("creates `sessions` keyed on the token hash, indexed by user and expiry", async () => {
    expect((await columnsOf("sessions")).map((c) => c.name)).toEqual([
      "id",
      "user_id",
      "created_at",
      "expires_at",
      "user_agent",
      // 0006: which provider minted it, read by logout to decide where the
      // browser goes next. Nothing gates on it.
      "provider",
    ]);
    // `id` is the SHA-256 of the cookie's token, so it must be the primary key:
    // the per-request lookup is by it and nothing else.
    expect((await columnsOf("sessions")).find((c) => c.name === "id")?.pk).toBe(1);
    expect(await indexesOf("sessions")).toEqual(["sessions_expiry", "sessions_user"]);
  });

  it("creates `auth_events` with no CHECK on `kind` and exactly two indexes", async () => {
    expect((await columnsOf("auth_events")).map((c) => c.name)).toEqual([
      "id",
      "at",
      "kind",
      "user_id",
      "actor",
      "provider",
      "detail",
    ]);
    expect((await columnsOf("auth_events")).find((c) => c.name === "id")?.pk).toBe(1);

    // **No CHECK on `kind`, deliberately** — the reasoning `content_refs.kind`
    // and `schedules.action` record: SQLite cannot widen a CHECK without
    // rebuilding the table, and `foundation/passkeys.md` adds kinds. Unknown
    // kinds are screened on read, as `api_tokens.scopes` are.
    await env.DB.prepare(
      "insert into auth_events (id, at, kind) values ('evt_a', 1, 'a_kind_no_build_declares')",
    ).run();

    // A refused identity is recorded with no `user_id`, on purpose: it is an
    // address an identity provider vouched for, and "this person tried and is
    // not invited" is the admin's cue.
    await env.DB.prepare(
      `insert into auth_events (id, at, kind, user_id, provider, detail)
       values ('evt_b', 2, 'sign_in_refused', null, 'oidc', '{"email":"a@x.com"}')`,
    ).run();
    await env.DB.prepare("delete from auth_events").run();

    // Exactly two, and **deliberately none on `kind` or `provider`**: neither is
    // a filter any route takes, and adding one later is a deliberate act with a
    // measurement behind it — the rule `stories_draft_updated`'s removal set.
    expect(await indexesOf("auth_events")).toEqual(["auth_events_at", "auth_events_user"]);
    expect(await indexSql("auth_events_user")).toContain("at desc");
  });

  it("creates `login_challenges` with the index the rate limit counts on", async () => {
    expect((await columnsOf("login_challenges")).map((c) => c.name)).toEqual([
      "id",
      "email",
      "created_at",
      "expires_at",
      "consumed_at",
    ]);
    expect(await indexesOf("login_challenges")).toEqual(["login_challenges_email"]);
  });

  it("creates `api_tokens` with scopes as text and a revocation stamp", async () => {
    expect((await columnsOf("api_tokens")).map((c) => c.name)).toEqual([
      "id",
      "name",
      "scopes",
      "created_by",
      "created_at",
      "expires_at",
      "last_used_at",
      "revoked_at",
      // 0011: the scope a token is bound to, or null for none (decision 14).
      "site_id",
    ]);
    const siteId = (await columnsOf("api_tokens")).find((c) => c.name === "site_id");
    expect(siteId?.notnull).toBe(0);
    expect(siteId?.dflt_value).toBeNull();
    expect(await indexesOf("api_tokens")).toEqual(["api_tokens_created"]);
  });

  /**
   * `passkeys` (`0007_passkeys.sql`) — one WebAuthn credential per row.
   *
   * Three things here are decisions rather than mechanics: the credential id
   * being the primary key, the single index and the *absence* of the three that
   * were considered, and the absence of a CHECK on `alg`.
   */
  it("creates `passkeys` keyed on the credential id, with one index and no CHECK", async () => {
    expect((await columnsOf("passkeys")).map((c) => c.name)).toEqual([
      "id",
      "user_id",
      "public_key",
      "alg",
      "counter",
      "transports",
      "aaguid",
      "name",
      "backed_up",
      "created_at",
      "last_used_at",
    ]);

    // The credential id **as the authenticator returned it**, not a hash of it:
    // it is not a secret, the browser sends it in the clear on every assertion,
    // and sign-in is one probe by this value.
    const id = (await columnsOf("passkeys")).find((c) => c.name === "id");
    expect(id?.pk).toBe(1);
    expect(id?.type).toBe("TEXT");

    // A fresh row relies on both of these: an authenticator that reports no
    // counter and a credential that is not synced.
    expect((await columnsOf("passkeys")).find((c) => c.name === "counter")?.dflt_value).toBe("0");
    expect((await columnsOf("passkeys")).find((c) => c.name === "backed_up")?.dflt_value).toBe("0");
    for (const name of ["user_id", "public_key", "alg", "name", "created_at"]) {
      expect((await columnsOf("passkeys")).find((c) => c.name === name)?.notnull).toBe(1);
    }

    // Exactly one, and **deliberately none on `last_used_at`, `aaguid` or
    // `created_at` alone**: no route orders by any of them across users, so
    // adding one is a decision with a measurement behind it, as `shares_story`'s
    // absence is and as `stories_draft_updated`'s removal established.
    expect(await indexesOf("passkeys")).toEqual(["passkeys_user"]);
    expect(await indexSql("passkeys_user")).toContain("user_id");
    expect(await indexSql("passkeys_user")).toContain("created_at");

    await env.DB.prepare(
      "insert into users (id, email, name, role, created_at) values ('usr_pk', 'pk@x.com', 'PK', 'editor', 1)",
    ).run();

    // **No CHECK on `alg`, deliberately** — the reasoning `versions.kind` taught
    // and `content_refs.kind` learned: SQLite cannot widen a CHECK without a
    // table rebuild, and Ed25519 (-8) is in the WebAuthn registry. Adding it is
    // a `pubKeyCredParams` entry and a `coseToJwk` branch, not a migration.
    await env.DB.prepare(
      `insert into passkeys (id, user_id, public_key, alg, name, created_at)
       values ('cred_a', 'usr_pk', 'AQID', -8, 'A key from a later build', 1)`,
    ).run();
    const row = await env.DB.prepare("select counter, backed_up from passkeys where id = ?")
      .bind("cred_a")
      .first<{ counter: number; backed_up: number }>();
    expect(row).toEqual({ counter: 0, backed_up: 0 });

    // The credential id is unique by being the primary key: two rows for one
    // credential would mean an assertion the lookup has to choose between.
    await expect(
      env.DB.prepare(
        `insert into passkeys (id, user_id, public_key, alg, name, created_at)
         values ('cred_a', 'usr_pk', 'BAUG', -7, 'Same id', 2)`,
      ).run(),
    ).rejects.toThrow(/UNIQUE constraint failed/i);

    await env.DB.batch([
      env.DB.prepare("delete from passkeys"),
      env.DB.prepare("delete from users"),
    ]);
  });
});

describe("content migrations ledger", () => {
  it("creates `schema_migrations` keyed on the migration id", async () => {
    expect((await columnsOf("schema_migrations")).map((c) => c.name)).toEqual([
      "id",
      "applied_at",
      "actor",
      "stories_seen",
      "stories_changed",
      "mutations",
      "failed",
    ]);
    // One row per migration: a re-run updates it rather than appending a second
    // history of the same thing.
    expect((await columnsOf("schema_migrations")).find((c) => c.name === "id")?.pk).toBe(1);
  });
});

/**
 * `schedules` (`0003_schedules.sql`) — scheduled publish and unpublish.
 *
 * Three things here are decisions rather than mechanics, and all three are pinned:
 * the two partial indexes, the *absence* of a third, and the absence of a CHECK on
 * `action` and `status`.
 */
describe("schedules", () => {
  const insert = (id: string, storyId: string, action: string, at: number, status = "pending") =>
    env.DB.prepare(
      `insert into schedules (id, story_id, action, at, status, created_at) values (?, ?, ?, ?, ?, 1)`,
    )
      .bind(id, storyId, action, at, status)
      .run();

  beforeEach(async () => {
    await env.DB.prepare("delete from schedules").run();
  });

  it("has every column, in order, with the defaults a fresh row relies on", async () => {
    expect((await columnsOf("schedules")).map((c) => c.name)).toEqual([
      "id",
      "story_id",
      "action",
      "at",
      "status",
      "actor",
      "created_at",
      "attempts",
      "last_error",
    ]);
    const byName = new Map((await columnsOf("schedules")).map((c) => [c.name, c]));
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("status")?.dflt_value).toBe("'pending'");
    expect(byName.get("attempts")?.dflt_value).toBe("0");
    expect(byName.get("actor")?.notnull).toBe(0);
    expect(byName.get("last_error")?.notnull).toBe(0);

    // Proven rather than read off the schema: an insert naming none of the three.
    await insert("sch_defaults", "sty_home", "publish", 5000);
    const row = await env.DB.prepare(
      "select status, attempts, last_error, actor from schedules where id = ?",
    )
      .bind("sch_defaults")
      .first<{ status: string; attempts: number; last_error: null; actor: null }>();
    expect(row).toEqual({ status: "pending", attempts: 0, last_error: null, actor: null });
  });

  it("has exactly two indexes, both partial on status", async () => {
    // The third one somebody will reach for is `(story_id)`, and it is deliberately
    // absent — see the last test in this block.
    expect(await indexesOf("schedules")).toEqual(["schedules_due", "schedules_story_action"]);
    for (const name of ["schedules_due", "schedules_story_action"]) {
      expect([name, await indexSql(name)]).toEqual([
        name,
        expect.stringMatching(/where status = 'pending'/i),
      ]);
    }
    // `(at, id)` is the sweep's order and the list route's keyset, in that order.
    expect(await indexSql("schedules_due")).toMatch(/\(\s*at\s*,\s*id\s*\)/i);
  });

  it("is what makes a site with nothing scheduled pay nothing", async () => {
    // The partial condition is the whole of that claim: with no pending row, the
    // index the sweep probes is an empty B-tree. Asserted as a query plan rather
    // than as prose, because "the sweep uses `schedules_due`" is the property, and
    // an index added later without the `where` would silently stop it being true.
    const { results } = await env.DB.prepare(
      `explain query plan
       select id from schedules where status = 'pending' and at <= 1 order by at, id limit 2`,
    ).all<{ detail: string }>();
    expect(results.map((r) => r.detail).join(" ")).toContain("schedules_due");
  });

  it("allows one pending schedule per document per action, and a window of two", async () => {
    await insert("sch_a", "sty_home", "publish", 1000);
    // The other half of a campaign window: same document, different action.
    await insert("sch_b", "sty_home", "unpublish", 2000);
    // A second pending publish for the same document is what the unique index is
    // for: a queue of contradictory instructions has no answer to "when does this
    // go live".
    await expect(insert("sch_c", "sty_home", "publish", 3000)).rejects.toThrow(
      /UNIQUE constraint failed/i,
    );
  });

  it("lets a retained failure sit beside a fresh pending schedule", async () => {
    // The reason both indexes are partial. A failed row is kept so somebody can see
    // it (`ScheduleStatus`), and it must not block rescheduling the same thing.
    await insert("sch_old", "sty_home", "publish", 1000, "failed");
    await insert("sch_new", "sty_home", "publish", 9000);
    const row = await env.DB.prepare("select count(*) as n from schedules").first<{ n: number }>();
    expect(row?.n).toBe(2);
  });

  it("constrains neither `action` nor `status`, so widening either costs no DDL", async () => {
    // The lesson `versions.kind` taught and `content_refs.kind` acted on: SQLite
    // cannot widen a CHECK without rebuilding the table, and an unpublish is not
    // representable in `versions` to this day because of it. A third action — a
    // scheduled checkpoint — is one enum value here and no migration.
    await insert("sch_future", "sty_home", "checkpoint", 1);
    await insert("sch_state", "sty_about", "publish", 1, "whatever");
    const rows = await env.DB.prepare("select action, status from schedules order by id").all<{
      action: string;
      status: string;
    }>();
    expect(rows.results).toEqual([
      { action: "checkpoint", status: "pending" },
      { action: "publish", status: "whatever" },
    ]);
  });

  it("does NOT have `schedules_story`, for a query that is a scan over a tiny table", async () => {
    // `?story=` without a status cannot use the partial unique index, so it scans —
    // over a table bounded by "pending plus broken". `stories_draft_updated` was an
    // index created for a query nobody had written and it cost every story write for
    // ten migrations; `assets` records the same refusal for its two new sorts.
    //
    // Asserted as an absence so adding one is a deliberate act with a measurement
    // behind it, which means this assertion failing is the conversation.
    expect(await indexesOf("schedules")).not.toContain("schedules_story");
  });
});

describe("content index", () => {
  it("creates `content_index` keyed on (story, locale, field) with both value columns", async () => {
    expect((await columnsOf("content_index")).map((c) => c.name)).toEqual([
      "story_id",
      "locale",
      "field",
      "text_value",
      "num_value",
    ]);
    // `''` is the source locale, so a single-locale site has one row per field and
    // no null handling anywhere.
    expect((await columnsOf("content_index")).find((c) => c.name === "locale")?.dflt_value).toBe(
      "''",
    );
    expect(await indexesOf("content_index")).toEqual(["content_index_lookup", "content_index_num"]);
  });

  it("creates `content_refs` keyed on (from, to_id, kind), indexed inbound", async () => {
    // `to_id`, not `to_story`: the column holds whatever `kind` says it holds — a
    // story id for `link` and `reference`, an R2 object key for `asset`
    // (`0002_asset_refs.sql`). The rename is what keeps the column from lying about
    // what is in it now that asset usage lives in the same table.
    expect((await columnsOf("content_refs")).map((c) => c.name)).toEqual([
      "from_story",
      "to_id",
      "kind",
    ]);
    // Inbound is the direction "used by N documents" reads.
    expect(await indexesOf("content_refs")).toEqual(["content_refs_to"]);
  });

  it("carries the inbound index and the primary key through the rename", async () => {
    // SQLite rewrites the schema text of every index naming a renamed column, so
    // this should be automatic — and "the index quietly points at nothing now" is
    // the failure a rename has, so it is asserted rather than assumed.
    expect(await indexSql("content_refs_to")).toMatch(/\(\s*to_id\s*\)/i);

    const table = await env.DB.prepare(
      "select sql from sqlite_master where name = 'content_refs'",
    ).first<{ sql: string }>();
    expect(table?.sql).toMatch(/primary key\s*\(\s*from_story\s*,\s*to_id\s*,\s*kind\s*\)/i);
  });

  it("takes a third kind of edge, because `kind` was never CHECK-constrained", async () => {
    // The whole of what "widen `content_refs`" cost, proven: an asset edge inserts
    // with an R2 key as its target and no DDL was needed to allow it. Had `kind`
    // carried a CHECK, this would be a table rebuild instead of a rename.
    await env.DB.prepare("insert into content_refs (from_story, to_id, kind) values (?, ?, ?)")
      .bind("sty_page", "ast_abc123abc123-logo.svg", "asset")
      .run();
    const row = await env.DB.prepare(
      "select from_story as f, to_id as t from content_refs where kind = 'asset'",
    ).first<{ f: string; t: string }>();
    expect(row).toEqual({ f: "sty_page", t: "ast_abc123abc123-logo.svg" });
    await env.DB.prepare("delete from content_refs").run();
  });

  it("takes a fourth kind of edge, a form id, with the same no-DDL widening", async () => {
    // `content_refs` answers "which published documents render this form" --
    // a question a cache tag cannot answer, because a tag is a string nothing
    // joins on (docs/specs/content-model/forms.md architecture decision 8).
    // `kind` still carries no CHECK, so this is a rename-era rename's whole
    // point paid off a second time: no DDL for the fourth kind either.
    await env.DB.prepare("insert into content_refs (from_story, to_id, kind) values (?, ?, ?)")
      .bind("sty_page", "frm_abc123abc123", "form")
      .run();
    const row = await env.DB.prepare(
      "select from_story as f, to_id as t from content_refs where kind = 'form'",
    ).first<{ f: string; t: string }>();
    expect(row).toEqual({ f: "sty_page", t: "frm_abc123abc123" });
    await env.DB.prepare("delete from content_refs").run();
  });
});

/**
 * `content_text` + `content_fts` (`0005_content_fts.sql`) — the full-text index.
 *
 * Shape only; that FTS5 *behaves* the way the design leans on it behaving is
 * fts-smoke.test.ts's job. Three of the four assertions here are decisions rather
 * than mechanics: `autoincrement` (so a rowid is never reused under an index keyed
 * by rowid), one index and only one, and the **absence** of `content_fts_content`,
 * which is the only observable proof that `content='content_text'` took and the
 * prose is stored once rather than twice.
 */
describe("content search index", () => {
  it("creates `content_text` with id, story_id, locale, title, body in that order", async () => {
    expect((await columnsOf("content_text")).map((c) => c.name)).toEqual([
      "id",
      "story_id",
      "locale",
      "title",
      "body",
    ]);
    // '' is the source locale, as `content_index` — one row per locale a document
    // renders in, and no null handling anywhere.
    const cols = await columnsOf("content_text");
    expect(cols.find((c) => c.name === "locale")?.dflt_value).toBe("''");
    expect(cols.find((c) => c.name === "title")?.dflt_value).toBe("''");
    expect(cols.find((c) => c.name === "body")?.dflt_value).toBe("''");
  });

  it("makes `id` an autoincrement rowid, so a deleted id is never handed out again", async () => {
    // FTS5 keys its index by rowid and has no other handle on a row. SQLite's
    // default allocation reuses the largest deleted id, so without `autoincrement`
    // a stale token entry could land on a different document's recycled rowid and
    // make one page findable by another page's words.
    //
    // Asserted through `sqlite_sequence`, which SQLite creates only for a table
    // declared `autoincrement`, rather than by reading the DDL text: the table
    // existing *is* the behaviour.
    const table = await env.DB.prepare(
      "select sql from sqlite_master where name = 'content_text'",
    ).first<{ sql: string }>();
    expect(table?.sql).toMatch(/integer\s+primary\s+key\s+autoincrement/i);

    const seq = await env.DB.prepare(
      "select count(*) as n from sqlite_master where name = 'sqlite_sequence'",
    ).first<{ n: number }>();
    expect(seq?.n).toBe(1);
  });

  it("has `content_text_story` unique on (story_id, locale), and no other index", async () => {
    expect(await indexesOf("content_text")).toEqual(["content_text_story"]);
    const sql = await indexSql("content_text_story");
    expect(sql).toMatch(/create\s+unique\s+index/i);
    expect(sql).toMatch(/\(\s*story_id\s*,\s*locale\s*\)/i);
  });

  it("does NOT have `content_text_locale`, for a query nothing starts from", async () => {
    // The standing refusal: an index nothing reads is asserted absent rather than
    // created on spec. `stories_draft_updated` is the example that cost ten
    // migrations of write amplification for a query nobody ever wrote, and
    // `schedules_story`, `shares_story` and `assets.filename`/`size` are the same
    // measurement made since.
    expect(await indexesOf("content_text")).not.toContain("content_text_locale");
  });

  it("creates `content_fts` external to `content_text`, so the prose is stored once", async () => {
    const names = async (like: string) => {
      const { results } = await env.DB.prepare(
        "select name from sqlite_master where name like ? order by name",
      )
        .bind(like)
        .all<{ name: string }>();
      return results.map((r) => r.name);
    };

    expect(await names("content_fts%")).toEqual([
      "content_fts",
      "content_fts_config",
      "content_fts_data",
      "content_fts_docsize",
      "content_fts_idx",
    ]);

    // The one that carries the decision: a *non*-external FTS5 table has a
    // `%_content` shadow table holding a second copy of every body. Its absence is
    // the only observable proof that `content='content_text'` took, and it would
    // come back silently if a future migration recreated this table without it.
    expect(await names("content_fts_content")).toEqual([]);
  });
});

/**
 * `shares` (`0004_shares.sql`) — draft preview links.
 *
 * Four things here are decisions rather than mechanics: the **absence** of any role
 * or scope column (which is what stops a share becoming an `Actor`), `expires_at`
 * being `not null` where `api_tokens.expires_at` is nullable, the named unique index
 * on `token_hash` rather than a column constraint, and the absence of
 * `shares_story`. All four are pinned.
 */
describe("shares", () => {
  const insert = (
    id: string,
    hash: string,
    storyId: string,
    expiresAt: number,
    revokedAt: number | null = null,
  ) =>
    env.DB.prepare(
      `insert into shares (id, token_hash, story_id, created_at, expires_at, revoked_at)
       values (?, ?, ?, 1, ?, ?)`,
    )
      .bind(id, hash, storyId, expiresAt, revokedAt)
      .run();

  beforeEach(async () => {
    await env.DB.prepare("delete from shares").run();
  });

  it("has every column, in order, with the defaults a fresh row relies on", async () => {
    expect((await columnsOf("shares")).map((c) => c.name)).toEqual([
      "id",
      "token_hash",
      "story_id",
      "created_by",
      "created_at",
      "expires_at",
      "revoked_at",
      "last_viewed_at",
      "views",
      "note",
      // 0011: the site a share renders in. A site, not a role or a scope a caller
      // acts under, so the absence test below still holds.
      "site_id",
    ]);
    const byName = new Map((await columnsOf("shares")).map((c) => [c.name, c]));
    expect(byName.get("site_id")?.dflt_value).toBe("'default'");
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("views")?.dflt_value).toBe("0");
    expect(byName.get("revoked_at")?.notnull).toBe(0);
    expect(byName.get("last_viewed_at")?.notnull).toBe(0);
    expect(byName.get("note")?.notnull).toBe(0);

    await insert("shr_defaults", "hash_defaults", "sty_home", 9_000_000);
    const row = await env.DB.prepare(
      "select views, revoked_at, last_viewed_at, note, created_by from shares where id = ?",
    )
      .bind("shr_defaults")
      .first<Record<string, unknown>>();
    expect(row).toEqual({
      views: 0,
      revoked_at: null,
      last_viewed_at: null,
      note: null,
      created_by: null,
    });
  });

  it("carries no role and no scope column, which is what keeps a share out of the actor model", async () => {
    // The load-bearing absence of the whole feature. `users` has `role`,
    // `api_tokens` has `scopes`, and both resolve into the `Actor` every route gate
    // reads. A column here of either shape is the change that would quietly turn a
    // review link into a credential, so it is asserted rather than remembered.
    const names = (await columnsOf("shares")).map((c) => c.name);
    expect(names).not.toContain("role");
    expect(names).not.toContain("scopes");
    expect(names).not.toContain("user_id");
  });

  it("requires an expiry, unlike `api_tokens`", async () => {
    // A token with no expiry is a legitimate shape (a CI job that outlives every
    // person who set it up). A preview link with no expiry is a permanent public URL
    // for unpublished content, which is the one thing this feature must not become —
    // so the column insists, and the ceiling is MAX_SHARE_DAYS in auth/shares.ts.
    expect((await columnsOf("shares")).find((c) => c.name === "expires_at")?.notnull).toBe(1);
    expect((await columnsOf("api_tokens")).find((c) => c.name === "expires_at")?.notnull).toBe(0);
    await expect(
      env.DB.prepare(
        "insert into shares (id, token_hash, story_id, created_at) values (?, ?, ?, 1)",
      )
        .bind("shr_forever", "hash_forever", "sty_home")
        .run(),
    ).rejects.toThrow(/NOT NULL constraint failed/i);
  });

  it("has exactly two indexes, and the token lookup is a *named* unique one", async () => {
    // Named rather than left to a `unique` column constraint, which SQLite would call
    // `sqlite_autoindex_shares_1` — filtered out by `indexesOf`, so the uniqueness of
    // the feature's whole lookup path would be the one property no test could see.
    expect(await indexesOf("shares")).toEqual(["shares_created", "shares_token"]);
    expect(await indexSql("shares_token")).toMatch(/unique/i);
    expect(await indexSql("shares_token")).toMatch(/\(\s*token_hash\s*\)/i);
    expect(await indexSql("shares_created")).toMatch(/\(\s*created_at\s+desc\s*\)/i);
  });

  it("refuses two rows sharing a token hash, so one secret is one grant", async () => {
    await insert("shr_a", "hash_same", "sty_home", 9_000_000);
    await expect(insert("shr_b", "hash_same", "sty_about", 9_000_000)).rejects.toThrow(
      /UNIQUE constraint failed/i,
    );
  });

  it("lets one document carry several links at once", async () => {
    // Three reviewers, three individually revocable links. There is deliberately no
    // unique index on `story_id` — contrast `schedules_story_action`, where a queue of
    // contradictory instructions has no answer to "when does this go live".
    await insert("shr_1", "hash_1", "sty_home", 9_000_000);
    await insert("shr_2", "hash_2", "sty_home", 9_000_000);
    await insert("shr_3", "hash_3", "sty_home", 9_000_000, 5);
    const row = await env.DB.prepare("select count(*) as n from shares").first<{ n: number }>();
    expect(row?.n).toBe(3);
  });

  it("computes live/lapsed from two columns and the clock, with no status column", async () => {
    // `revoked_at is null and expires_at > now` is the whole state machine, which is
    // why there is no enum to widen here and therefore no CHECK to rebuild the table
    // over — the lesson `versions.kind` taught, answered by not having the column.
    await insert("shr_live", "hash_live", "sty_home", 9_000_000);
    await insert("shr_expired", "hash_expired", "sty_home", 100);
    await insert("shr_revoked", "hash_revoked", "sty_about", 9_000_000, 50);
    const { results } = await env.DB.prepare(
      "select id from shares where revoked_at is null and expires_at > ? order by id",
    )
      .bind(1000)
      .all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(["shr_live"]);
  });

  it("does NOT have `shares_story`, for a query that is a scan over a tiny table", async () => {
    // `?story=` scans, over a table bounded by links somebody typed by hand — the
    // identical measurement `schedules_story` refused on and `assets.filename`/`size`
    // before it. `stories_draft_updated` is the standing example of the other choice.
    //
    // Asserted as an absence so adding one is a deliberate act with a measurement
    // behind it, which means this assertion failing is the conversation.
    expect(await indexesOf("shares")).not.toContain("shares_story");
  });

  // That 0004 leaves `stories` alone needs no test of its own: every assertion in
  // this file runs against the schema the whole directory produced, so `stories`'
  // own "has exactly these seven indexes" above is already the check.
});

/**
 * `forms` + `form_responses` (`0010_forms.sql`,
 * `docs/specs/content-model/forms.md`). A form is a row, not a document
 * (architecture decision 1): no foreign key to `stories` and no draft, so the
 * only lifecycle here is `open`/`closes_at` against the clock, the same
 * live/lapsed rule `shares` already established.
 */
describe("forms", () => {
  const insert = (id: string, name: string, label: string, createdAt = 1, updatedAt = 1) =>
    env.DB.prepare(
      `insert into forms (id, name, label, created_at, updated_at) values (?, ?, ?, ?, ?)`,
    )
      .bind(id, name, label, createdAt, updatedAt)
      .run();

  beforeEach(async () => {
    await env.DB.prepare("delete from forms").run();
  });

  it("has every column, in order, with the defaults a fresh row relies on", async () => {
    expect((await columnsOf("forms")).map((c) => c.name)).toEqual([
      "id",
      "name",
      "label",
      "fields",
      "version",
      "open",
      "closes_at",
      "closed_message",
      "success_message",
      "submit_label",
      "redirect_to",
      "created_at",
      "updated_at",
      // 0011.
      "site_id",
      // 0014: sections, as JSON.
      "layout",
      // 0017: attachments, as JSON.
      "actions",
    ]);

    const byName = new Map((await columnsOf("forms")).map((c) => [c.name, c]));
    expect(byName.get("layout")?.dflt_value).toBe("'{}'");
    expect(byName.get("layout")?.notnull).toBe(1);
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("fields")?.dflt_value).toBe("'[]'");
    expect(byName.get("version")?.dflt_value).toBe("1");
    expect(byName.get("open")?.dflt_value).toBe("1");
    expect(byName.get("closed_message")?.dflt_value).toBe("''");
    expect(byName.get("success_message")?.dflt_value).toBe("''");
    expect(byName.get("submit_label")?.dflt_value).toBe("'Submit'");
    expect(byName.get("closes_at")?.notnull).toBe(0);
    expect(byName.get("redirect_to")?.notnull).toBe(0);

    await insert("frm_defaults", "contact", "Contact us");
    const row = await env.DB.prepare(
      `select fields, layout, version, open, closes_at, closed_message, success_message,
              submit_label, redirect_to
       from forms where id = ?`,
    )
      .bind("frm_defaults")
      .first<Record<string, unknown>>();
    expect(row).toEqual({
      fields: "[]",
      layout: "{}",
      version: 1,
      open: 1,
      closes_at: null,
      closed_message: "",
      success_message: "",
      submit_label: "Submit",
      redirect_to: null,
    });
  });

  it("has exactly two indexes: the slug lookup and the list screen ordering", async () => {
    expect(await indexesOf("forms")).toEqual(["forms_name", "forms_updated"]);
    expect(await indexSql("forms_name")).toMatch(/unique/i);
    // The site leads since 0011, and `createForm`'s `on conflict (site_id, name)`
    // names exactly these columns: a target naming fewer matches no index.
    expect(await indexSql("forms_name")).toMatch(/\(\s*site_id\s*,\s*name\s*\)/i);
    expect(await indexSql("forms_updated")).toMatch(
      /\(\s*site_id\s*,\s*updated_at\s+desc\s*,\s*id\s*\)/i,
    );
  });

  it("lets two sites each hold a form with the same name", async () => {
    await env.DB.prepare(
      `insert into forms (id, name, label, created_at, updated_at, site_id)
       values ('frm_a', 'contact', 'Contact', 1, 1, 'default'),
              ('frm_b', 'contact', 'Contact', 1, 1, 'alpha')`,
    ).run();
    const row = await env.DB.prepare("select count(*) as n from forms").first<{ n: number }>();
    expect(row?.n).toBe(2);
  });

  it("refuses two forms sharing a name, so the slug is a real lookup key", async () => {
    await insert("frm_a", "contact", "Contact");
    await expect(insert("frm_b", "contact", "Contact again")).rejects.toThrow(
      /UNIQUE constraint failed/i,
    );
  });

  it("lets two forms share a label, because the label is prose and the name is the key", async () => {
    await insert("frm_a", "contact", "Contact us");
    await insert("frm_b", "contact-2", "Contact us");
    const row = await env.DB.prepare("select count(*) as n from forms").first<{ n: number }>();
    expect(row?.n).toBe(2);
  });

  it('has no "closed" or "status" column, because the effective state is computed against the clock', async () => {
    // `open = 1 and (closes_at is null or closes_at > now)` is the whole state
    // machine -- the same rule 0004_shares.sql's live/lapsed established -- so
    // there is nothing stored here that could disagree with the clock.
    const names = (await columnsOf("forms")).map((c) => c.name);
    expect(names).not.toContain("closed");
    expect(names).not.toContain("status");
  });

  it("does NOT have a `form_fields` table, because fields are one JSON column", async () => {
    // `pragma_table_info` on a table that does not exist answers no rows at all,
    // which is what makes this an assertion of absence rather than a no-op.
    // Asserted because a projection table would be a second write path into one
    // fact (forms.md architecture decision 2), and adding one should be a
    // deliberate act with a measurement behind it, not a drift.
    expect(await columnsOf("form_fields")).toEqual([]);
  });
});

/**
 * `option_lists` (`0016_option_sources.sql`, `docs/specs/content-model/form-option-sources.md`
 * decision 6): the last good list a host option source returned. Read by primary key
 * only, so it carries no other index.
 */
describe("option_lists", () => {
  beforeEach(async () => {
    await env.DB.prepare("delete from option_lists").run();
  });

  it("has every column, in order", async () => {
    expect((await columnsOf("option_lists")).map((c) => c.name)).toEqual([
      "brand",
      "source",
      "key",
      "options",
      "digest",
      "loaded_at",
      "attempted_at",
      "failures",
      "failure",
    ]);
  });

  it("is keyed by brand, source and key together, in that order", async () => {
    const pk = (await columnsOf("option_lists"))
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    expect(pk).toEqual(["brand", "source", "key"]);
  });

  it("is a rowid-less table with no secondary index", async () => {
    const row = await env.DB.prepare(
      "select sql from sqlite_master where name = 'option_lists'",
    ).first<{ sql: string }>();
    expect(row?.sql.toLowerCase()).toContain("without rowid");
    expect(await indexesOf("option_lists")).toEqual([]);
  });

  it("is nullable where a never-loaded row is, and defaults the failure count to 0", async () => {
    const byName = new Map((await columnsOf("option_lists")).map((c) => [c.name, c]));
    for (const name of ["options", "digest", "loaded_at", "failure"]) {
      expect(byName.get(name)?.notnull, name).toBe(0);
    }
    for (const name of ["brand", "source", "key", "attempted_at", "failures"]) {
      expect(byName.get(name)?.notnull, name).toBe(1);
    }
    expect(byName.get("failures")?.dflt_value).toBe("0");
    await env.DB.prepare(
      "insert into option_lists (brand, source, key, attempted_at) values ('', 'countries', '[]', 1)",
    ).run();
    const row = await env.DB.prepare("select failures, options from option_lists").first<{
      failures: number;
      options: string | null;
    }>();
    expect(row).toEqual({ failures: 0, options: null });
  });

  it("refuses a second row for one brand, source and key, and keeps brands apart", async () => {
    const insert = (brand: string) =>
      env.DB.prepare(
        "insert into option_lists (brand, source, key, attempted_at) values (?, 'countries', '[]', 1)",
      )
        .bind(brand)
        .run();
    await insert("");
    await insert("harbour");
    await expect(insert("")).rejects.toThrow();
  });
});

/**
 * `0019_asset_access.sql` (`docs/specs/platform/asset-access.md`): four nullable columns
 * and the purge queue. **No index on `assets`**: the route reads by key on the unique
 * index `0001` already has, and "gated only" is a scan like every asset filter but
 * folder and tag.
 */
describe("asset access", () => {
  it("adds four nullable columns with no default, so every existing row is public and inheriting", async () => {
    for (const [table, names] of [
      ["assets", ["access", "effective_access"]],
      ["asset_folders", ["access", "effective_access"]],
    ] as const) {
      const cols = await columnsOf(table);
      for (const name of names) {
        const col = cols.find((c) => c.name === name);
        expect(col?.type, `${table}.${name}`).toBe("TEXT");
        expect(col?.notnull, `${table}.${name}`).toBe(0);
        expect(col?.dflt_value, `${table}.${name}`).toBeNull();
      }
    }
  });

  it("adds no index on assets, and none that mentions access", async () => {
    expect((await indexesOf("assets")).filter((n) => n.includes("access"))).toEqual([]);
    expect((await indexesOf("asset_folders")).filter((n) => n.includes("access"))).toEqual([]);
  });

  it("has asset_purges with its columns, a partial index on the pending ones and no foreign key", async () => {
    expect((await columnsOf("asset_purges")).map((c) => c.name)).toEqual([
      "asset_id",
      "site_id",
      "queued_at",
      "settle_at",
      "purged_at",
      "attempts",
      "last_error",
    ]);
    const attempts = (await columnsOf("asset_purges")).find((c) => c.name === "attempts");
    expect(attempts?.notnull).toBe(1);
    expect(attempts?.dflt_value).toBe("0");
    expect(await indexesOf("asset_purges")).toEqual(["asset_purges_pending"]);
    const sql = await indexSql("asset_purges_pending");
    expect(sql).toMatch(/\(\s*site_id\s*\)/i);
    expect(sql).toMatch(/where\s+purged_at is null/i);
    const { results } = await env.DB.prepare(
      "select * from pragma_foreign_key_list('asset_purges')",
    ).all();
    expect(results).toEqual([]);
  });

  it("keys the queue by asset, so a re-queue is an upsert", async () => {
    await env.DB.prepare(
      "insert into asset_purges (asset_id, site_id, queued_at, settle_at) values ('ast_p', 'default', 1, 2)",
    ).run();
    await expect(
      env.DB.prepare(
        "insert into asset_purges (asset_id, site_id, queued_at, settle_at) values ('ast_p', 'default', 1, 2)",
      ).run(),
    ).rejects.toThrow(/UNIQUE constraint failed/i);
    await env.DB.prepare("delete from asset_purges").run();
  });
});

/**
 * `0020_upload_tickets.sql` (`docs/specs/platform/mcp-upload-handoff.md`): one table, no
 * foreign key, and a check that a ticket has at most one holder.
 */
describe("upload_tickets", () => {
  it("has its columns, an expiry index and no foreign key", async () => {
    expect((await columnsOf("upload_tickets")).map((c) => c.name)).toEqual([
      "id",
      "session_id",
      "token_id",
      "site_id",
      "filename",
      "access",
      "size",
      "created_at",
      "expires_at",
    ]);
    expect(await indexesOf("upload_tickets")).toEqual(["upload_tickets_expiry"]);
    const { results } = await env.DB.prepare(
      "select * from pragma_foreign_key_list('upload_tickets')",
    ).all();
    expect(results).toEqual([]);
  });

  it("refuses a ticket with both a session and a token, and accepts neither", async () => {
    const insert = (session: string | null, token: string | null) =>
      env.DB.prepare(
        "insert into upload_tickets (id, session_id, token_id, site_id, filename, created_at, expires_at) values (?, ?, ?, 'default', 'a.png', 1, 2)",
      ).bind(`t_${session}_${token}`, session, token);
    await expect(insert("s", "t").run()).rejects.toThrow(/CHECK constraint failed/i);
    await insert(null, null).run();
    await insert("s", null).run();
    await insert(null, "t").run();
    await env.DB.prepare("delete from upload_tickets").run();
  });
});

/**
 * `forms.actions` and the two tables of `0017_form_actions.sql`
 * (`docs/specs/content-model/form-actions.md`). No foreign keys and no CHECK, so a
 * delete is an explicit batch and an enum-shaped column is screened on read.
 */
describe("forms.actions", () => {
  it("is not null and defaults to an empty array, so an old row means no actions", async () => {
    const col = (await columnsOf("forms")).find((c) => c.name === "actions");
    expect(col?.notnull).toBe(1);
    expect(col?.dflt_value).toBe("'[]'");
    await env.DB.prepare("delete from forms").run();
    await env.DB.prepare(
      "insert into forms (id, name, label, created_at, updated_at) values ('f', 'f', 'F', 1, 1)",
    ).run();
    const row = await env.DB.prepare("select actions from forms").first<{ actions: string }>();
    expect(row?.actions).toBe("[]");
  });
});

describe("form_deliveries", () => {
  beforeEach(async () => {
    await env.DB.prepare("delete from form_deliveries").run();
  });

  it("has every column, in order", async () => {
    expect((await columnsOf("form_deliveries")).map((c) => c.name)).toEqual([
      "response_id",
      "action",
      "form_id",
      "status",
      "attempts",
      "next_at",
      "claim",
      "host",
      "inputs_map",
      "reference",
      "failure",
      "detail",
      "created_at",
      "updated_at",
    ]);
  });

  it("is keyed by response and action, in that order", async () => {
    const pk = (await columnsOf("form_deliveries"))
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    expect(pk).toEqual(["response_id", "action"]);
  });

  it("is nullable where a row created failed or settled is, and defaults the rest", async () => {
    const byName = new Map((await columnsOf("form_deliveries")).map((c) => [c.name, c]));
    for (const name of ["next_at", "claim", "inputs_map", "reference", "failure", "detail"]) {
      expect(byName.get(name)?.notnull, name).toBe(0);
    }
    for (const name of [
      "response_id",
      "action",
      "form_id",
      "status",
      "attempts",
      "host",
      "created_at",
      "updated_at",
    ]) {
      expect(byName.get(name)?.notnull, name).toBe(1);
    }
    expect(byName.get("status")?.dflt_value).toBe("'pending'");
    expect(byName.get("attempts")?.dflt_value).toBe("0");
    expect(byName.get("host")?.dflt_value).toBe("''");
    await env.DB.prepare(
      "insert into form_deliveries (response_id, action, form_id, created_at, updated_at) values ('r', 'a', 'f', 1, 1)",
    ).run();
    const row = await env.DB.prepare(
      "select status, attempts, host, next_at, claim from form_deliveries",
    ).first();
    expect(row).toEqual({ status: "pending", attempts: 0, host: "", next_at: null, claim: null });
  });

  it("refuses a second delivery of one action for one response", async () => {
    const insert = (response: string, action: string) =>
      env.DB.prepare(
        "insert into form_deliveries (response_id, action, form_id, created_at, updated_at) values (?, ?, 'f', 1, 1)",
      )
        .bind(response, action)
        .run();
    await insert("r", "a");
    await insert("r", "b");
    await insert("s", "a");
    await expect(insert("r", "a")).rejects.toThrow();
  });

  it("has exactly the two secondary indexes, the due one partial on pending", async () => {
    expect(await indexesOf("form_deliveries")).toEqual([
      "form_deliveries_due",
      "form_deliveries_form",
    ]);
    const due = await indexSql("form_deliveries_due");
    expect(due).toMatch(/\(\s*next_at\s*\)/);
    expect(due).toMatch(/where\s+status\s*=\s*'pending'/i);
    expect(await indexSql("form_deliveries_form")).toMatch(/\(\s*form_id\s*,\s*status\s*\)/);
  });

  it("declares no foreign key and no check constraint", async () => {
    const row = await env.DB.prepare(
      "select sql from sqlite_master where name = 'form_deliveries'",
    ).first<{ sql: string }>();
    expect(row?.sql.toLowerCase()).not.toContain("references");
    expect(row?.sql.toLowerCase()).not.toContain("check");
  });
});

describe("form_refusals", () => {
  it("has every column, in order, all not null", async () => {
    const cols = await columnsOf("form_refusals");
    expect(cols.map((c) => c.name)).toEqual(["ip_hash", "form_id", "created_at"]);
    for (const c of cols) expect(c.notnull, c.name).toBe(1);
  });

  it("has no primary key, because a refusal has no identity", async () => {
    expect((await columnsOf("form_refusals")).filter((c) => c.pk > 0)).toEqual([]);
  });

  it("has the throttle index, newest first within an address", async () => {
    expect(await indexesOf("form_refusals")).toEqual([
      "form_refusals_age",
      "form_refusals_throttle",
    ]);
    expect(await indexSql("form_refusals_throttle")).toMatch(
      /\(\s*ip_hash\s*,\s*created_at\s+desc\s*\)/i,
    );
  });

  it("has an age index, so the prune does not scan the table", async () => {
    expect(await indexSql("form_refusals_age")).toMatch(/\(\s*created_at\s*\)/i);
  });
});

describe("form_responses", () => {
  const insert = (
    id: string,
    formId: string,
    bodyHash: string,
    createdAt = 1,
    ipHash: string | null = null,
  ) =>
    env.DB.prepare(
      `insert into form_responses (id, form_id, version, created_at, body_hash, ip_hash)
       values (?, ?, 1, ?, ?, ?)`,
    )
      .bind(id, formId, createdAt, bodyHash, ipHash)
      .run();

  beforeEach(async () => {
    await env.DB.prepare("delete from form_responses").run();
  });

  it("has every column, in order, with the defaults a fresh row relies on", async () => {
    expect((await columnsOf("form_responses")).map((c) => c.name)).toEqual([
      "id",
      "form_id",
      "version",
      "created_at",
      "data",
      "locale",
      "page",
      "ip_hash",
      "body_hash",
      "files",
      // 0011: the site it was submitted on.
      "site_id",
      // 0014: the questions this response was never asked, as JSON.
      "unasked",
      // 0016: { question: { value: label } } for each answered sourced question.
      "option_labels",
    ]);

    const byName = new Map((await columnsOf("form_responses")).map((c) => [c.name, c]));
    expect(byName.get("unasked")?.dflt_value).toBe("'[]'");
    expect(byName.get("unasked")?.notnull).toBe(1);
    expect(byName.get("option_labels")?.dflt_value).toBe("'{}'");
    expect(byName.get("option_labels")?.notnull).toBe(1);
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("data")?.dflt_value).toBe("'{}'");
    expect(byName.get("locale")?.dflt_value).toBe("''");
    expect(byName.get("page")?.dflt_value).toBe("''");
    expect(byName.get("files")?.dflt_value).toBe("'[]'");
    // Nullable: a local dev run carries no client IP at all (decision 10's own
    // note), and the row is still worth keeping.
    expect(byName.get("ip_hash")?.notnull).toBe(0);
    expect(byName.get("body_hash")?.notnull).toBe(1);

    await insert("res_defaults", "frm_x", "hash_defaults");
    const row = await env.DB.prepare(
      "select data, locale, page, files, ip_hash, unasked from form_responses where id = ?",
    )
      .bind("res_defaults")
      .first<Record<string, unknown>>();
    expect(row).toEqual({
      data: "{}",
      locale: "",
      page: "",
      files: "[]",
      ip_hash: null,
      unasked: "[]",
    });
  });

  it("has exactly four indexes: the keyset, the duplicate reader, the partial throttle and the site filter", async () => {
    expect(await indexesOf("form_responses")).toEqual([
      "form_responses_dupe",
      "form_responses_form",
      "form_responses_site",
      "form_responses_throttle",
    ]);
    expect(await indexSql("form_responses_site")).toMatch(
      /\(\s*form_id\s*,\s*site_id\s*,\s*created_at\s+desc\s*,\s*id\s*\)/i,
    );
    expect(await indexSql("form_responses_form")).toMatch(
      /\(\s*form_id\s*,\s*created_at\s+desc\s*,\s*id\s*\)/i,
    );
    expect(await indexSql("form_responses_dupe")).toMatch(
      /\(\s*form_id\s*,\s*body_hash\s*,\s*created_at\s+desc\s*\)/i,
    );
  });

  it("scopes the throttle index to rows with a client IP, the partial shape 0003_schedules.sql established", async () => {
    expect(await indexSql("form_responses_throttle")).toMatch(
      /\(\s*ip_hash\s*,\s*created_at\s+desc\s*\)/i,
    );
    expect(await indexSql("form_responses_throttle")).toMatch(/where\s+ip_hash\s+is\s+not\s+null/i);
  });

  it("lets one form collect many responses, and orders them newest first per form", async () => {
    await insert("res_1", "frm_x", "hash_1", 100);
    await insert("res_2", "frm_x", "hash_2", 300);
    await insert("res_3", "frm_y", "hash_3", 200);
    const { results } = await env.DB.prepare(
      "select id from form_responses where form_id = ? order by created_at desc, id",
    )
      .bind("frm_x")
      .all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(["res_2", "res_1"]);
  });

  it("does NOT index `data`, because the responses search is a substring scan", async () => {
    // No index serves a leading wildcard LIKE anyway (decision 16's sibling
    // reasoning to the export's own) -- asserted as an absence so adding one is
    // a deliberate act with a measurement behind it.
    expect(await indexesOf("form_responses")).not.toContain("form_responses_data");
  });
});

/**
 * `0011_sites.sql`'s new tables (`docs/specs/foundation/multi-site.md`, "D1
 * migration `0011_sites.sql`"): the registry, grants, and preview grants.
 */
describe("sites", () => {
  it("has every column, in order, and one row: the default site, live", async () => {
    expect((await columnsOf("sites")).map((c) => c.name)).toEqual([
      "id",
      "kind",
      "name",
      "group_id",
      "status",
      "preview_origin",
      "created_at",
      "updated_at",
      // 0013.
      "brand",
    ]);
    const { results } = await env.DB.prepare(
      "select id, kind, name, group_id, status, preview_origin from sites",
    ).all();
    // A deployment with no `sites` is this one row forever: every backfilled row
    // names it, and it has no preview origin, so preview across origins is off.
    expect(results).toEqual([
      {
        id: "default",
        kind: "site",
        name: "Default",
        group_id: null,
        status: "live",
        preview_origin: null,
      },
    ]);
  });

  it("constrains kind and status, and leaves status nullable for a group", async () => {
    const insert = (id: string, kind: string, status: string | null) =>
      env.DB.prepare(
        `insert into sites (id, kind, name, status, created_at, updated_at) values (?, ?, ?, ?, 1, 1)`,
      )
        .bind(id, kind, id, status)
        .run();
    await expect(insert("x", "region", "live")).rejects.toThrow(/CHECK constraint failed/i);
    await expect(insert("y", "site", "launched")).rejects.toThrow(/CHECK constraint failed/i);
    await insert("emea", "group", null);
    await env.DB.prepare("delete from sites where id <> 'default'").run();
  });

  it("makes a preview origin unique among the sites that have one", async () => {
    expect(await indexesOf("sites")).toEqual(["sites_group", "sites_preview"]);
    expect(await indexSql("sites_preview")).toMatch(/unique index/i);
    expect(await indexSql("sites_preview")).toMatch(/where preview_origin is not null/i);
  });

  it("maps a host to exactly one site", async () => {
    expect((await columnsOf("site_hosts")).map((c) => c.name)).toEqual(["host", "site_id"]);
    expect((await columnsOf("site_hosts")).find((c) => c.name === "host")?.pk).toBe(1);
    expect(await indexesOf("site_hosts")).toEqual(["site_hosts_site"]);
  });
});

/**
 * `0013_site_brands.sql` (`docs/specs/foundation/multi-brand.md` decision 4): one
 * nullable column, last, and null on every row until a deployment with `brands`
 * sets it.
 */
describe("sites.brand", () => {
  it("is the last column, nullable, with no default, and null on the default row", async () => {
    const column = (await columnsOf("sites")).at(-1);
    expect(column?.name).toBe("brand");
    expect(column?.notnull).toBe(0);
    expect(column?.dflt_value ?? null).toBeNull();
    const row = await env.DB.prepare("select brand from sites where id = 'default'").first();
    expect(row).toEqual({ brand: null });
  });

  it("adds no index: the registry snapshot reads every row", async () => {
    expect(await indexesOf("sites")).toEqual(["sites_group", "sites_preview"]);
  });
});

describe("site_roles", () => {
  it("has every column, keyed on (user, scope), with the role constrained", async () => {
    expect((await columnsOf("site_roles")).map((c) => c.name)).toEqual([
      "user_id",
      "scope_id",
      "role",
      "role_from",
      "created_at",
    ]);
    const byName = new Map((await columnsOf("site_roles")).map((c) => [c.name, c]));
    expect(byName.get("user_id")?.pk).toBe(1);
    expect(byName.get("scope_id")?.pk).toBe(2);
    expect(byName.get("role_from")?.notnull).toBe(0);
    expect(await indexesOf("site_roles")).toEqual(["site_roles_scope"]);
    expect(await indexSql("site_roles_scope")).toMatch(/\(\s*scope_id\s*,\s*user_id\s*\)/i);

    await env.DB.prepare(
      "insert into users (id, email, name, created_at) values ('usr_g', 'g@x.com', 'G', 1)",
    ).run();
    await expect(
      env.DB.prepare(
        "insert into site_roles (user_id, scope_id, role, created_at) values ('usr_g', '*', 'owner', 1)",
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);
    await env.DB.prepare(
      "insert into site_roles (user_id, scope_id, role, created_at) values ('usr_g', '*', 'admin', 1)",
    ).run();
    await expect(
      env.DB.prepare(
        "insert into site_roles (user_id, scope_id, role, created_at) values ('usr_g', '*', 'viewer', 1)",
      ).run(),
    ).rejects.toThrow(/UNIQUE constraint failed/i);
    await env.DB.batch([
      env.DB.prepare("delete from site_roles"),
      env.DB.prepare("delete from users"),
    ]);
  });

  it("declares its cascade as documentation; nothing relies on it", async () => {
    // `deleteUser` deletes grants explicitly in its batch (auth-session.test.ts
    // records the statement). The declaration is here so a reader of the schema
    // sees the relationship, not so a pragma can do the work.
    const { results } = await env.DB.prepare("select * from pragma_foreign_key_list(?)")
      .bind("site_roles")
      .all<{ table: string; from: string; on_delete: string }>();
    expect(results.map((r) => [r.table, r.from, r.on_delete])).toEqual([
      ["users", "user_id", "CASCADE"],
    ]);
  });
});

describe("site_grants", () => {
  it("has every column, and holds a session or a token, never both and never neither", async () => {
    expect((await columnsOf("site_grants")).map((c) => c.name)).toEqual([
      "id",
      "session_id",
      "token_id",
      "site_id",
      "code_hash",
      "token_hash",
      "created_at",
      "expires_at",
    ]);
    expect(await indexesOf("site_grants")).toEqual([
      "site_grants_code",
      "site_grants_expiry",
      "site_grants_session",
      "site_grants_token",
    ]);
    const insert = (id: string, session: string | null, token: string | null) =>
      env.DB.prepare(
        `insert into site_grants (id, session_id, token_id, site_id, created_at, expires_at)
         values (?, ?, ?, 'default', 1, 2)`,
      )
        .bind(id, session, token)
        .run();
    await expect(insert("g_both", "s", "t")).rejects.toThrow(/CHECK constraint failed/i);
    await expect(insert("g_none", null, null)).rejects.toThrow(/CHECK constraint failed/i);
    await insert("g_session", "s", null);
    await insert("g_token", null, "t");
    await env.DB.prepare("delete from site_grants").run();
  });
});

describe("the ledger", () => {
  const names = Object.keys(
    import.meta.glob("../../migrations/*.sql", { query: "?raw", import: "default" }),
  )
    .map((path) => path.split("/").at(-1) ?? path)
    .sort(compareMigrationFilenames);

  it("applies in this order, with 0009 a permanent gap and 0012 claimed but unwritten", () => {
    // The order wrangler and apply-schema.ts both apply in. This file's whole
    // database was built by running exactly these, so every assertion above is
    // a fresh-database run in filename order.
    expect(names).toEqual([
      "0001_init.sql",
      "0002_asset_refs.sql",
      "0003_schedules.sql",
      "0004_shares.sql",
      "0005_content_fts.sql",
      "0006_auth.sql",
      "0007_passkeys.sql",
      "0008_asset_organisation.sql",
      "0010_forms.sql",
      "0011_sites.sql",
      "0013_site_brands.sql",
      "0014_form_logic.sql",
      "0015_draft_data.sql",
      "0016_option_sources.sql",
      "0017_form_actions.sql",
      "0019_asset_access.sql",
      "0020_upload_tickets.sql",
    ]);
  });

  it("creates no triggers", async () => {
    // Decision 18: a trigger mirroring `users.role` into `site_roles` collided
    // with the seeds' own grant insert and minted grants on a rollback.
    const row = await env.DB.prepare(
      "select count(*) as n from sqlite_master where type = 'trigger'",
    ).first<{ n: number }>();
    expect(row?.n).toBe(0);
  });
});

/**
 * `0011` over a database that already has rows in it, which is what four live
 * databases are. The rest of this file sees the schema a fresh database gets;
 * this block rebuilds that database from nothing — `0001`…`0010` in filename
 * order, then a row in every table `0011` alters or rebuilds and a user at every
 * role, then `0011` — and compares before with after.
 *
 * **Everything is captured in `beforeAll`**, because the file's `beforeEach`
 * empties `stories` before every test. The block leaves the database with the
 * same schema it found, so it is last only to keep a failure here from
 * confusing the tests above.
 */
describe("0011 over a database with rows in it", () => {
  const files = Object.entries(
    import.meta.glob("../../migrations/*.sql", {
      eager: true,
      query: "?raw",
      import: "default",
    }) as Record<string, string>,
  )
    .map(([path, sql]) => ({ name: path.split("/").at(-1) ?? path, sql }))
    .sort((a, b) => compareMigrationFilenames(a.name, b.name));

  const apply = async (sql: string) =>
    env.DB.batch(splitSqlStatements(sql).map((q) => env.DB.prepare(q)));

  /** Every index's identity: its `sql`, whitespace-collapsed, or for an index a
   * constraint made (whose `sql` is null) the columns it covers. */
  const indexShapes = async (): Promise<Record<string, string>> => {
    const { results } = await env.DB.prepare(
      "select name, sql from sqlite_master where type = 'index' order by name",
    ).all<{ name: string; sql: string | null }>();
    const out: Record<string, string> = {};
    for (const { name, sql } of results) {
      if (sql) {
        out[name] = sql.replace(/\s+/g, " ");
        continue;
      }
      const cols = await env.DB.prepare("select name from pragma_index_info(?) order by seqno")
        .bind(name)
        .all<{ name: string }>();
      out[name] = `auto(${cols.results.map((c) => c.name).join(", ")})`;
    }
    return out;
  };

  const TABLES = [
    "stories",
    "redirects",
    "assets",
    "asset_folders",
    "asset_tags",
    "asset_taggings",
    "forms",
    "form_responses",
    "shares",
    "api_tokens",
    "users",
    "sessions",
  ] as const;
  type Rows = Record<string, Record<string, unknown>[]>;
  const rowsOf = async (): Promise<Rows> => {
    const out: Rows = {};
    for (const table of TABLES) {
      out[table] = (await env.DB.prepare(`select * from ${table} order by 1`).all()).results;
    }
    return out;
  };
  const columnNames = async (): Promise<Record<string, string[]>> => {
    const out: Record<string, string[]> = {};
    for (const table of TABLES) out[table] = (await columnsOf(table)).map((c) => c.name);
    return out;
  };

  let before: { indexes: Record<string, string>; rows: Rows; columns: Record<string, string[]> };
  let after: typeof before;
  let grants: Record<string, unknown>[];
  let siteRows: Record<string, unknown>[];

  beforeAll(async () => {
    // Drop everything the migrations made, newest first so no child outlives its
    // parent; the FTS table first, which takes its shadow tables with it.
    const tables = async () =>
      (
        await env.DB.prepare(
          `select name, sql from sqlite_master
            where type = 'table' and name not like 'sqlite_%' and substr(name, 1, 4) <> '_cf_'
              and name <> 'd1_migrations'
            order by rowid desc`,
        ).all<{ name: string; sql: string }>()
      ).results;
    for (const { name, sql } of await tables()) {
      if (/^create virtual table/i.test(sql)) await env.DB.prepare(`drop table ${name}`).run();
    }
    for (const { name } of await tables()) await env.DB.prepare(`drop table ${name}`).run();
    expect(await tables()).toEqual([]);

    for (const file of files) {
      if (file.name === "0011_sites.sql") break;
      await apply(file.sql);
    }

    // A row in every table 0011 touches, and one user at every role, two of
    // whose roles a provider placed.
    await env.DB.batch(
      [
        `insert into users (id, email, name, role, role_from, created_at) values
           ('usr_v', 'v@x.com', 'V', 'viewer', null, 11),
           ('usr_e', 'e@x.com', 'E', 'editor', 'okta', 12),
           ('usr_p', 'p@x.com', 'P', 'publisher', null, 13),
           ('usr_a', 'a@x.com', 'A', 'admin', 'entra', 14)`,
        `insert into sessions (id, user_id, created_at, expires_at) values ('ses_a', 'usr_a', 1, 9)`,
        `insert into stories (id, type, parent_id, slug, path, ord, title, created_at, updated_at, draft_updated_at) values
           ('sty_home', 'page', null, '', '', 'a0', 'Home', 1, 2, null),
           ('sty_about', 'page', null, 'about', 'about', 'a1', 'About', 1, 3, 4),
           ('sty_team', 'page', 'sty_about', 'team', 'about/team', 'a0', 'Team', 1, 5, null),
           ('rec_ada', 'person', null, 'ada', null, 'a0', 'Ada', 1, 6, null)`,
        `insert into redirects (from_path, to_path, status, source, story_id, created_at) values
           ('old-about', 'about', 301, 'auto', 'sty_about', 7),
           ('promo', 'https://example.com/', 302, 'manual', null, 8)`,
        `insert into asset_folders (id, parent_id, name, path, created_at) values
           ('fld_a', null, 'Clients', 'clients', 9),
           ('fld_b', 'fld_a', 'Acme', 'clients/acme', 10)`,
        `insert into asset_tags (id, name, slug, created_at) values
           ('tag_a', 'Headshot', 'headshot', 11),
           ('tag_b', 'Aerial', 'aerial', 12)`,
        `insert into assets (id, key, filename, content_type, size, created_at, folder_id, description) values
           ('ast_1', 'k/1.png', '1.png', 'image/png', 100, 13, 'fld_b', 'A photo')`,
        `insert into asset_taggings (asset_id, tag_id) values ('ast_1', 'tag_a'), ('ast_1', 'tag_b')`,
        `insert into forms (id, name, label, fields, created_at, updated_at) values
           ('frm_a', 'contact', 'Contact', '[{"name":"email"}]', 14, 15)`,
        `insert into form_responses (id, form_id, version, created_at, data, body_hash, ip_hash) values
           ('res_a', 'frm_a', 1, 16, '{"email":"x@y.z"}', 'hash_a', 'ip_a')`,
        `insert into shares (id, token_hash, story_id, created_by, created_at, expires_at) values
           ('shr_a', 'th_a', 'sty_home', 'usr_a', 17, 99)`,
        `insert into api_tokens (id, name, scopes, created_by, created_at) values
           ('tok_a', 'ci', '["read"]', 'usr_a', 18)`,
      ].map((sql) => env.DB.prepare(sql)),
    );

    before = { indexes: await indexShapes(), rows: await rowsOf(), columns: await columnNames() };
    const at = files.findIndex((file) => file.name === "0011_sites.sql");
    await apply(files[at]?.sql ?? "");
    after = { indexes: await indexShapes(), rows: await rowsOf(), columns: await columnNames() };
    grants = (
      await env.DB.prepare(
        "select user_id, scope_id, role, role_from, created_at from site_roles order by user_id",
      ).all()
    ).results;
    siteRows = (await env.DB.prepare("select id from sites").all()).results;
    // Whatever landed after 0011 (0013's `sites.brand`), so the schema is the one
    // this file found.
    for (const file of files.slice(at + 1)) await apply(file.sql);

    // Leave the schema as found, and the rows gone.
    await env.DB.batch(
      [
        "site_roles",
        "sessions",
        "shares",
        "api_tokens",
        "asset_taggings",
        "assets",
        "asset_tags",
        "asset_folders",
        "form_responses",
        "forms",
        "redirects",
        "stories",
        "users",
      ].map((t) => env.DB.prepare(`delete from ${t}`)),
    );
  });

  it("backfills exactly one `*` grant per user, at their role and with who decided it", () => {
    expect(grants).toEqual([
      { user_id: "usr_a", scope_id: "*", role: "admin", role_from: "entra", created_at: 14 },
      { user_id: "usr_e", scope_id: "*", role: "editor", role_from: "okta", created_at: 12 },
      { user_id: "usr_p", scope_id: "*", role: "publisher", role_from: null, created_at: 13 },
      { user_id: "usr_v", scope_id: "*", role: "viewer", role_from: null, created_at: 11 },
    ]);
    expect(siteRows).toEqual([{ id: "default" }]);
  });

  it("keeps every column of every table it rebuilds or alters, adding only its own", () => {
    const added: Record<string, string[]> = {
      stories: ["site_id", "forked_from"],
      redirects: ["site_id"],
      assets: ["site_id"],
      asset_folders: ["site_id"],
      asset_tags: ["site_id"],
      forms: ["site_id"],
      form_responses: ["site_id"],
      shares: ["site_id"],
      api_tokens: ["site_id"],
    };
    for (const table of TABLES) {
      expect(after.columns[table], table).toEqual([
        ...(before.columns[table] ?? []),
        ...(added[table] ?? []),
      ]);
    }
  });

  it("keeps every row, each now on the default site", () => {
    const stamped: Record<string, Record<string, unknown>> = {
      stories: { site_id: "default", forked_from: null },
      redirects: { site_id: "default" },
      assets: { site_id: "default" },
      asset_folders: { site_id: "default" },
      asset_tags: { site_id: "default" },
      forms: { site_id: "default" },
      form_responses: { site_id: "default" },
      shares: { site_id: "default" },
      // A token is bound to no scope unless somebody binds it (decision 14).
      api_tokens: { site_id: null },
    };
    for (const table of TABLES) {
      expect(before.rows[table]?.length, table).toBeGreaterThan(0);
      expect(after.rows[table], table).toEqual(
        (before.rows[table] ?? []).map((row) => ({ ...row, ...stamped[table] })),
      );
    }
  });

  it("changes the index set only by the intended re-keys and the new tables", () => {
    const b = before.indexes;
    const a = after.indexes;
    // Re-keyed in place: the same statement with the site leading its columns.
    // `stories_edited` stays an expression index over the coalesce.
    const reKeyed = [
      "assets_created",
      "assets_filename",
      "assets_size",
      "forms_name",
      "forms_updated",
      "redirects_to",
      "stories_edited",
      "stories_parent_ord",
      "stories_parent_slug",
      "stories_path",
      "stories_title",
      "stories_type",
      "stories_type_slug",
    ];
    for (const name of reKeyed) {
      expect(a[name], name).toBe(b[name]?.replace(/ on (\w+) \(/, " on $1 (site_id, "));
    }
    expect(a.stories_edited).toMatch(/\(site_id, coalesce\(draft_updated_at, updated_at\) desc/);
    // The primary key the redirects rebuild changed.
    expect(b.sqlite_autoindex_redirects_1).toBe("auto(from_path)");
    expect(a.sqlite_autoindex_redirects_1).toBe("auto(site_id, from_path)");

    // The two column constraints the rebuilds replaced with named indexes.
    const removed = ["sqlite_autoindex_asset_folders_2", "sqlite_autoindex_asset_tags_2"];
    expect(b.sqlite_autoindex_asset_folders_2).toBe("auto(path)");
    expect(b.sqlite_autoindex_asset_tags_2).toBe("auto(slug)");
    const addedNames = [
      "asset_folders_path",
      "asset_tags_slug",
      "form_responses_site",
      "site_grants_code",
      "site_grants_expiry",
      "site_grants_session",
      "site_grants_token",
      "site_hosts_site",
      "site_roles_scope",
      "sites_group",
      "sites_preview",
      "sqlite_autoindex_site_grants_1",
      "sqlite_autoindex_site_hosts_1",
      "sqlite_autoindex_site_roles_1",
      "sqlite_autoindex_sites_1",
    ];
    expect(
      Object.keys(a)
        .filter((n) => !(n in b))
        .sort(),
    ).toEqual(addedNames);
    expect(
      Object.keys(b)
        .filter((n) => !(n in a))
        .sort(),
    ).toEqual(removed);

    // And every other index is byte-for-byte what it was, `asset_folders_parent`
    // and both rebuilt tables' primary keys included.
    const untouched = Object.keys(b).filter(
      (n) => !reKeyed.includes(n) && !removed.includes(n) && n !== "sqlite_autoindex_redirects_1",
    );
    expect(untouched).toContain("asset_folders_parent");
    expect(untouched).toContain("sqlite_autoindex_asset_folders_1");
    for (const name of untouched) expect(a[name], name).toBe(b[name]);
  });
});
