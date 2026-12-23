---
paths:
  - "src/server/query.ts"
  - "test/workers/query*.test.ts"
---

## Ordered listings

**An ordered listing by an `indexed` field is one capped index walk, and `contentSql` is the oracle (v1.8.2).**
`runQuery` runs `indexedOrderSql`'s statement (three `union all` arms: numeric value, text-only value, no value;
`cross join` from `content_index` so the walk stays the outer loop; a later arm gated behind a leading
`select 1 where …` row, because a `where` term would not stop the scan) in place of `contentSql`'s `left join`
statement, which stays exactly as it was, is the fallback, and is what `test/workers/query-order.test.ts`
compares every page against. **`content_index` has no type or site column**, so the walk is capped
(`WALK_FACTOR`, `WALK_SLACK`) in rows *read* (it orders by the one index column only, because the full sort key
makes SQLite read and sort a whole tie group, and trusts only rows strictly before its K-th value) and a page it
cannot fill falls back to the old statement; `query-order-cost.test.ts`
asserts rows read at thousands of rows for the shapes that go wrong (a field shared with a larger type, a small
site beside a large one, a selective filter, a boolean or few-valued field). Change either test's subject and both are the guard. `ord`,
`publishedAt`, `title` and search never take the new path. `querySlice` is its own method, **not** an option on
`query`, so `query`'s type (and `Awaited<ReturnType<…>>` of it) is what it was; `query-types.test.ts` pins that.
