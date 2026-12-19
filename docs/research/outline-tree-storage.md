# Storing the outline tree: sibling order and concurrent moves

Research for [#657](https://github.com/podlove/radiator/issues/657), part of the map [#655](https://github.com/podlove/radiator/issues/655). As of 2026-12-18.

## Summary

- **No option stops cycles by itself.** "A below B" and "B below A" can both be saved unless changes to an outline run one after another and the server checks the ancestors.
- **Linked list** (old design): a move writes up to 3 rows. Overlapping moves can make nodes disappear, and Postgres constraints do not catch it.
- **Integers**: without gaps, most changes renumber siblings. With gaps, most changes write 1 row, but typing 10 to 16 lines in one spot uses up a gap of 1,000 to 65,536.
- **Fractional indexes**: 1 row per move, no renumbering. Two people can get the same key, which is easy to detect and repair. Keys need byte-wise sorting.
- **`ltree` paths**: simplest read and cheapest cycle check, but a move rewrites the whole subtree.
- Logseq used a linked list and replaced it with fractional indexes (in the code since April 2024, released with 2.0), because of broken chains. Figma also uses a parent link plus a fractional index.
- At our size (a few hundred nodes) reading should be cheap with every option (not measured). The difference is how many rows a change writes and what a lost race destroys.

## How to read this

- **(inferred)** means: my conclusion from the cited sources, not stated there.
- **(simulated)** means: I replayed it in a small throwaway script, not in Postgres and not in the old app.
- SQL here is a sketch. None of it was run.
- Postgres links go to version 18, because [`min_pg_version` on main is 18][repo-ex].
- `deps/...` paths point to the versions in our `mix.lock`: ash 3.42.1, ash_postgres 2.16.0, ecto_sql 3.15.0.
- Letters in the row counts: `d` = descendants of the node, `k` = siblings after it, `s` = all siblings in the group.
- All counts assume that every node row stores its `outline_id`. The old code did this too (`container_id`).

## What is the same for every option

### Cycles

A is moved below B while B is moved below A. Each move is fine alone. Together they cut both nodes off from the root. Figma describes [exactly this case][figma-mp], and so does the paper [A highly-available move operation for replicated trees][move-op] (§2.2). The paper also reports that Google Drive ended in a permanent error state after such a move in the authors' test.

- **Without one-at-a-time changes:** both transactions read the old tree, both checks pass, both commit (inferred). In Read Committed, the default, a query [only sees data committed before it began][pg-rc].
- **With one change at a time per outline:** the second move sees the first and can be rejected. The rule is simple: [reject a move if the moved node is an ancestor of the destination][move-op] (§2.2). [Figma's server rejects such updates][figma-mp] too.
- **The check is still needed.** The old `move_node` only rejects a node as its own direct parent ([outline.ex L254-L264][old-move]). Moving a node to the first place below its own grandchild passes [the validation][old-valid-move]. So the old code could build a cycle even with a single writer (read from the code and simulated).
- A foreign key does not help. In a cycle every `parent_id` points to an existing row (inferred).

For the options with `parent_id`, the check walks up from the new parent. `UNION` instead of `UNION ALL` [drops repeated rows][pg-cycle], so the query ends even if a cycle already exists:

```sql
WITH RECURSIVE up AS (
  SELECT id, parent_id FROM nodes WHERE id = :new_parent_id
  UNION
  SELECT n.id, n.parent_id FROM nodes n JOIN up ON n.id = up.parent_id
)
SELECT EXISTS (SELECT 1 FROM up WHERE id = :moved_id);
```

If the outline is already loaded, the same walk in Elixir is a few lines.

### Ways to run changes one at a time

- **Lock the outline row** with [`SELECT ... FOR UPDATE`][pg-rowlock]. AshPostgres supports this lock (`deps/ash_postgres/lib/data_layer.ex:4915`).
- **Advisory lock** per outline. Postgres [does not enforce its use][pg-advisory]; every writer must remember it.
- **`SERIALIZABLE`** transactions. One of two conflicting transactions fails and [the application must retry it][pg-ser].
- **One process per outline.** Figma runs [one process per document][figma-mp]. The old code had one queue for *all* outlines ([application.ex][old-app], `max_demand: 1`). That only orders changes inside one BEAM node (inferred).

Two details matter (inferred from the linked docs):

- Take the lock first, then read the tree in a *separate* query. In Read Committed [each command gets a new snapshot][pg-rc]. In Repeatable Read the snapshot is taken [once, at the first statement][pg-rr], so it can be older than the lock.
- Moving a subtree to another outline needs both locks. Always take them in the same order, for example by id. Postgres names this as [the best defence against deadlocks][pg-deadlock].

### What can still go wrong with one change at a time

The order is then clear, but the second person decided on an old view of the tree:

- The node they wanted to insert after is deleted, or is now in another place.
- "Move to index 3" now means another place, because somebody inserted a line above. Figma shows the same shift [for index-based operations][figma-seq]. An anchor such as "after node X" does not shift.
- The target is now inside the moved node (the cycle case).
- Somebody moved a node into a subtree just before it was deleted. The moved node is deleted too.

So the server must check each command again, inside the lock, for every option.

### Rows of nodes that nobody edited

Some options also write rows of neighbours or descendants. If "the first save wins" uses one version number per row, moving a neighbour also changes the version of the node that somebody else is typing in. That person gets a conflict without a real one (inferred). Ash's built-in `optimistic_lock(:version)` works on the whole record (`deps/ash/lib/ash/resource/change/builtins.ex:53`). Figma has this as an explicit goal: [moving an object should not conflict with changes to its other properties][figma-mp].

### Outdent depends on the rule, not only on storage

In the old code, the siblings *after* an outdented node become its children ([outline.ex L757-L799][old-outdent], covered by [a test][old-outdent-test]). So `k` extra rows get a new parent with **every** option. Logseq has the same default and [a setting to switch it off][logseq-outdent].

## Option 1: linked list (`parent_id` + `prev_id`)

### Rows written

| Operation | Needed | Old code |
| --- | --- | --- |
| Insert | 1 new + 0–1 next sibling | Same rows, but the new row is written twice: `INSERT`, then `UPDATE` ([L77-L139][old-insert]) |
| Move | 1–3: node, old next, new next | 1–3 ([L698-L738][old-domove]) |
| Move up or down by one | 2–3 | 2–3 ([L803-L841][old-updown]) |
| Indent | 1–2: node, old next | 1–2 ([L745-L753][old-indent]) |
| Outdent | 1–3 | 1 + `k` + 0–1, because later siblings become children ([L757-L799][old-outdent]) |
| Delete | 1 + `d` deleted, 0–1 updated | Same, plus one wasted `UPDATE` for each deleted descendant that has a next sibling ([L570-L606][old-remove]) |
| Move subtree to another outline | 1 + `d`, plus 0–1 old next and 0–1 new next | About the same number, **but the subtree becomes flat** ([L340-L345][old-container]) |

About the last row: every descendant is inserted again without a parent, so it lands at the top level. This is read from the code. The old tests only move nodes without children.

### What `validations.ex` had to look for

[The tree validation][old-valid-tree] ran after each event in dev and test only ([dispatch.ex][old-dispatch]). It finds:

- **Nodes that cannot be reached from the root:** the number of rows in the outline differs from the number found by walking down. Reasons are a missing parent, a parent in another outline, or a cycle.
- **No first sibling, or more than one** (`prev_id` is empty).
- **A broken chain:** two nodes with the same `prev_id`, a gap, a loop, or a `prev_id` that points to another sibling group.
- For a move: a new `prev` that is [not a child of the new parent][old-valid-move].

More places where the old code could break the list:

- **Merging two nodes that both have children** gives two first children. [The merge][old-merge] changes `parent_id` of the children, but does not join the two chains (read from the code and simulated). The old tests only cover the case where one of the two nodes has children.
- **Split and delete do not run in one transaction.** [Split][old-split] has the comment "missing transaction!!". A crash in between leaves half of the change.

### Concurrent moves without one-at-a-time changes

Siblings 1, 2, 3, 4, 5. One person moves 2 to the end. At the same time, another person moves 3 to the top. Both read the old list, and both write row 3 (simulated with the rows the old code writes):

| Last write on row 3 | Stored `prev` values | What the user sees |
| --- | --- | --- |
| Second person | 1→3, 2→5, 3→none, 4→2, 5→4 | Only 3 and 1. Nodes 2, 4 and 5 form a loop. |
| First person | 1→3, 2→5, 3→1, 4→2, 5→4 | Nothing. There is no first node. |

The correct result is 3, 1, 4, 5, 2. All five `prev` values are different and all point to siblings, so no unique or foreign key constraint reports this. [The old ordering function][old-order] starts at the node without `prev` and follows the chain. Unreachable nodes are silently left out.

### With one-at-a-time changes

Correct, if the neighbours are read again inside the lock. Every operation must still repair the chain itself; see the merge case.

### Reading

- **In Elixir:** one query by `outline_id`, group by parent, follow `prev_id` in each group, then walk the tree. The old [`list_nodes_by_node_container`][old-list] does the first three steps. It does not return display order, because the groups come out in the order of a map.
- **In SQL:** a recursive query that follows "first child" and "next sibling". A plain `ORDER BY` cannot do it.

```sql
WITH RECURSIVE walk AS (
  SELECT n.id, n.parent_id, ARRAY[1] AS sort_path
  FROM nodes n
  WHERE n.outline_id = :outline_id AND n.parent_id IS NULL AND n.prev_id IS NULL
  UNION ALL
  SELECT n.id, n.parent_id,
         CASE WHEN n.prev_id = w.id
              THEN trim_array(w.sort_path, 1) || (w.sort_path[cardinality(w.sort_path)] + 1)
              ELSE w.sort_path || 1 END
  FROM nodes n
  JOIN walk w ON n.prev_id = w.id OR (n.parent_id = w.id AND n.prev_id IS NULL)
)
SELECT * FROM walk ORDER BY sort_path;
```

## Option 2: integer positions (`parent_id` + `position`)

### Rows written

| Operation | Dense (0, 1, 2, …) | With gaps (100, 200, …) |
| --- | --- | --- |
| Insert | 1 + siblings after the new place | 1 |
| Move inside one parent | 1 + siblings between old and new place | 1 |
| Move to another parent | 1 + later siblings in both groups | 1 |
| Indent | 1 + `k` | 1 |
| Outdent | 1 + `k` + siblings after the old parent | 1 (old rule: 1 + `k`) |
| Delete | 1 + `d` deleted, `k` updated | 1 + `d` deleted |
| Move subtree to another outline | 1 + `d` + later siblings in both groups | 1 + `d` |
| Sometimes | – | Gap is full: all `s` siblings are renumbered |

With dense numbers, old places can stay empty after a move or delete. That saves the rewrite in the old group, and the order stays correct (inferred).

**How fast a gap fills up.** A new line gets the middle of the free range. If someone types one line after another between two fixed nodes, each line halves the rest (simulated): a gap of 100 takes 7 lines, 1,000 takes 10, 65,536 takes 16. Typing at the end of a list never fills a gap.

### Concurrent moves

- **Dense, without one-at-a-time changes:** two people insert at place 3. Both shift the later rows. The second `UPDATE` does not shift the first person's new row, because an update [does not see other rows changed at the same time][pg-rc]. Both new nodes end up at 3 (inferred).
- **Gaps, without one-at-a-time changes:** both compute the same middle and store the same number. Or one person renumbers the group while the other stores a number from the old scale, so the node lands in the wrong place (inferred).
- The damage is smaller than with a linked list: no node disappears. In the worst case the order is wrong or tied. The example from option 1 gives the correct result here if no renumbering is needed, because the two moves write different rows (inferred).
- **With one-at-a-time changes:** correct.

### Reading

- **In Elixir:** one query by `outline_id`, group by parent, sort by `{position, id}`, walk the tree.
- **In SQL:** the [depth-first pattern from the Postgres docs][pg-search]:

```sql
WITH RECURSIVE tree AS (
  SELECT n.*, ARRAY[n.position] AS sort_path
  FROM nodes n WHERE n.outline_id = :outline_id AND n.parent_id IS NULL
  UNION ALL
  SELECT n.*, t.sort_path || n.position
  FROM nodes n JOIN tree t ON n.parent_id = t.id
)
SELECT * FROM tree ORDER BY sort_path;
```

## Option 3: fractional indexes (`parent_id` + a key between the neighbours)

The key of a new or moved node lies between the keys of its two new neighbours. Only that one value changes ([Figma][figma-seq]).

### Rows written

The same as integers with gaps, but without renumbering: insert 1, move 1, indent 1, outdent 1 (old rule: 1 + `k`), delete 1 + `d`, subtree to another outline 1 + `d`.

### Which type for the key

- **String** (Figma, Logseq). It cannot run out of space, but it can grow. I measured the [rocicorp library][roci], which several ports copy:

  | Case (simulated) | Longest key |
  | --- | --- |
  | 1,000 nodes added at the end | 3 characters |
  | 10 / 100 / 1,000 lines typed one after another between two fixed nodes | 4 / 22 / 202 characters |
  | 10,000 random moves among 100 siblings | 8 characters |

- **`double precision`** runs out. Halving works only [around 50 times][mbe-frac].
- **`numeric`** has a trap. Postgres division keeps [at least 16 significant digits, not all of them][pg-numeric-src], so `(a + b) / 2` gets rounded after enough steps (inferred). In Elixir, `Decimal` rounds to 34 digits by default (`deps/decimal/lib/decimal/context.ex:96`).

**Sorting trap.** The keys use upper and lower case and [must be compared byte by byte][roci]. A normal text column sorts by language rules. [Collation `C` sorts by byte][pg-collation]. The Ecto docs mention this exact case: [a collation is useful "when using a fractional index"][ecto-collation]. Elixir compares binaries byte by byte, so sorting in Elixir is safe.

### Concurrent moves

- **Two people insert in the same gap** and get the same key. After that, no key fits between the two; the rocicorp library raises an error for equal keys. Known answers:
  - [Figma's server][figma-seq] gives the second node a new, unique key.
  - [Loro][loro] and [the CRDT version of the algorithm][mbe-frac] sort equal keys by an id, and can add random digits.
  - [Logseq][logseq-dup] finds siblings with the same key and gives them new keys.
- **Mixed lines.** If two people insert several lines in one place, [the lines can mix][figma-seq]. This does not happen if each line is inserted "after my previous line" and the server computes the key (inferred).
- **Parent and key belong together.** Figma stores both as [one property, so they change together][figma-mp]. For us: one `UPDATE` for both columns.
- **With one-at-a-time changes** and keys computed on the server, equal keys do not occur (inferred).

### Reading

The same as for integers. In SQL the key column needs collation `C`, also inside the array.

### Elixir libraries

The rocicorp README lists [compatible ports for Go, Python, Kotlin and Ruby][roci], none for Elixir. Hex has [a few small packages][hex], for example `fractional_index`, `zeno_indexing_ex`, `lex_sort_key` and `ecto_orderable`. I did not review them.

## Option 4: materialised path (`ltree`)

Each row stores the labels from the root to the node, for example `a0.a1V.a3`. The [`ltree` type][pg-ltree] sorts "in the order of a tree traversal, with the children of a node sorted by label text". So the label decides the sibling order. [Labels may contain letters, digits, `_` and `-`][pg-ltree], so base-62 fractional keys are valid labels.

- **Label = sort key** (such as a fractional index): `ORDER BY path` is display order.
- **Label = node id:** the path says nothing about sibling order. An extra position is needed, and then `ORDER BY path` is no longer display order.

### Rows written

| Operation | Label = sort key | Label = node id + `position` |
| --- | --- | --- |
| Insert | 1 | 1 |
| Move inside one parent | 1 + `d` | 1 |
| Move to another parent, indent | 1 + `d` | 1 + `d` |
| Outdent | 1 + `d` (old rule: plus all later siblings **with their descendants**) | Same |
| Delete | 1 + `d` | 1 + `d` |
| Move subtree to another outline | 1 + `d` | 1 + `d` |

### Concurrent moves

- **Without one-at-a-time changes:** one person moves A, another adds a child below A. The update of the subtree [does not see the new row][pg-rc]. The child keeps the old path, and no node exists there any more (inferred). With `parent_id` this is no conflict, because the child points to A's id.
- **A below B and B below A:** A becomes `B.A` and B becomes `A.B`. No row has the path `A` or `B` any more. This is not a loop, but both subtrees are cut off (inferred).
- **With one-at-a-time changes:** correct. The cycle check needs no recursion: reject if `new_parent_path <@ moved_path` ([operator][pg-ltree-ops]).

### Reading

`SELECT * FROM nodes WHERE outline_id = :outline_id ORDER BY path`, if the label is the sort key. [A B-tree index supports this order][pg-ltree-idx]. `ltree` compares labels [byte by byte][pg-ltree-src], so there is no collation trap.

A table can have both `path` and `parent_id`. Then the foreign key works again, but the two must always agree.

## Also seen: the parent stores a list of its children

This was not in the ticket, but several block editors do it. [Notion][notion] keeps an ordered array of child ids in each block. [BlockSuite (AFFiNE)][blocksuite] does the same.

- **Rows:** insert 1 new + 1 parent. Reorder 1 (the parent). Move, indent or outdent: 2 parents, plus the node if it also stores `parent_id`. Delete 1 + `d`, plus 1 parent. Other outline: 1 + `d` + 2 parents.
- **Concurrent moves:** two changes below the same parent always write the same row. A version check on that row detects this. Without a check, one change is lost. Cycles are possible as before (inferred).
- **Postgres:** a foreign key compares [column values with rows of the other table][pg-fk], not the elements of an array. So Postgres cannot check that the children exist or that a child is in only one list (inferred).
- Notion also stores `parent`, because [finding ancestors through the arrays is inefficient][notion]. Both directions must then agree.
- Figma decided against lists in the parent, because [a node could end up with several parents][figma-mp].

## What Postgres can enforce

| Rule | How | Limits |
| --- | --- | --- |
| Parent exists | [Self-referencing foreign key][pg-fk], `ON DELETE CASCADE` for subtrees | Not for a pure path. A path has no column to reference. |
| Parent is in the same outline | Foreign key `(outline_id, parent_id)` to `(outline_id, id)` | Needs a [non-deferrable unique constraint or a non-partial unique index][pg-references] on the target. |
| Only one node at each place | `UNIQUE NULLS NOT DISTINCT (outline_id, parent_id, position)`, or `prev_id` instead of `position`, or `UNIQUE (outline_id, path)` | Without [`NULLS NOT DISTINCT`][pg-unique], top-level nodes with an empty `parent_id` are not checked. |
| `prev_id` is a sibling | Foreign key `(outline_id, parent_id, prev_id)` to `(outline_id, parent_id, id)` | [Skipped if one column is NULL][pg-fk], so not for top-level nodes. |
| The linked list is one complete chain | Not possible with constraints (inferred) | See the example in option 1. |
| No cycles | Not possible with a simple constraint (inferred) | [`CHECK` cannot look at other rows][pg-check]. |

**When a unique constraint must be deferrable.** A normal unique constraint is checked [immediately, for each row][pg-compat]. `SET position = position + 1` can fail halfway, even if the result is valid. `DEFERRABLE INITIALLY IMMEDIATE` checks at the end of the statement. `INITIALLY DEFERRED` checks at commit.

- **Linked list:** a move changes up to 3 rows. With separate statements, as in the old code, the check must wait until commit.
- **Dense integers, and renumbering a full gap:** shifting several rows in one statement needs a deferrable constraint. A check at the end of the statement is enough.
- **Fractional index:** not needed for single moves.
- `CHECK` is never deferrable. A deferrable unique constraint [cannot be used for `ON CONFLICT`][pg-deferrable].

Exclusion constraints add little. For plain equality, [a unique constraint does it better][pg-exclude]. One exception: they can be partial *and* deferrable, while a unique constraint [cannot be made from a partial index][pg-altertable].

## What is awkward in Ash and Ecto

- **Deferrable unique constraint:** an Ash identity becomes `create unique_index(...)` (`deps/ash_postgres/lib/migration_generator/operation.ex:1121-1138`), and an index is not deferrable. `constraint/3` in Ecto only knows [check and exclusion][ecto-constraint]. It needs `custom_statements` with raw SQL, plus `unique_index_names` to get a normal error message (`deps/ash_postgres/lib/data_layer.ex:381`).
- **Errors at commit:** a deferred check fails at `COMMIT`. `db_connection` then raises the error (`deps/db_connection/lib/db_connection.ex:1814-1822`), and the AshPostgres `transaction/4` does not rescue it (`data_layer.ex:5286-5307`). I expect an exception, not an error on the changeset (inferred). `INITIALLY IMMEDIATE` avoids this.
- **Foreign keys** are well supported: `match_with` for several columns, `deferrable`, `on_delete: :delete`, `on_update: :update` (`deps/ash_postgres/lib/reference.ex`).
- **Collation:** Ecto migrations have [`collation:`][ecto-collation]. I found no such option in AshPostgres 2.16.0, so the generated migration must be edited by hand.
- **Recursive queries:** Ash has no query syntax for them. The AshPostgres guide shows a manual relationship with an Ecto CTE, and [recommends `ltree` instead "if at all possible"][ash-manual]. Ecto's Postgres adapter writes only `name AS (query)`, without `SEARCH` or `CYCLE` (`deps/ecto_sql/lib/ecto/adapters/postgres/connection.ex:599-618`), so the sort array must be built by hand. Loading one outline and building the tree in Elixir avoids all of this.
- **`ltree`:** AshPostgres has the type `AshPostgres.Ltree` (`deps/ash_postgres/lib/types/ltree.ex`). The `ltree` extension must be added to the repo. I found no helpers for operators such as `<@`, so they need `fragment`.
- **Transactions:** [our repo sets `prefer_transaction?` to `false`][repo-ex]. An action without hooks then opens no transaction. Actions with hooks and manual actions still do (`deps/ash/lib/ash/changeset/changeset.ex:4781-4799`). Moves that write several rows must make sure they run in one.
- **Moving a subtree to another outline:** with the foreign key on `(outline_id, parent_id)` and `ON UPDATE CASCADE`, Postgres [copies the new value to the referencing rows][pg-fk]. Changing the top node should then be enough. It still writes 1 + `d` rows (inferred, not tested).

## Who uses what

| Product | Order of siblings | Concurrent moves | Source |
| --- | --- | --- | --- |
| Figma | Parent link + fractional index as a string | Server rejects cycles and assigns unique keys. Last write wins per property. | [Multiplayer][figma-mp], [Ordered sequences][figma-seq] |
| Logseq 0.10 | Linked list: `:block/parent` + `:block/left` | About 200 lines of code to find and repair broken chains and loops | [Schema 0.10.15][logseq-old-schema], [commit that removed it][logseq-commit] |
| Logseq 2.0 | `:block/parent` + fractional index in `:block/order` | [Server rejects a batch made on an old state][logseq-stale]. Clients repair equal keys. [A move below an own descendant is skipped][logseq-cycle]. | [Schema][logseq-schema], [order.cljs][logseq-order] |
| Notion | Ordered list of child ids in each block, plus `parent` | Changes are sent as transactions, saved or rejected as a whole | [Data model][notion] |
| AFFiNE (BlockSuite) | List of child ids in each block (Yjs array) | CRDT library | [types.ts][blocksuite] |
| Athens (no longer maintained) | Dense integers in `:block/order` | [Two removals in one go leave a gap][athens-adr] | [order.cljc][athens-order] |
| Workflowy | API: `parent_id` + number `priority`. The examples use 100 and 200. | API: a node cannot move below itself or its descendants | [API][workflowy] |
| Dynalist | API: `children` list; moves use `parent_id` + `index` | Not documented | [API][dynalist] |
| Loro (CRDT library) | Parent link + fractional index, equal keys sorted by peer id | Moves are sorted by time. A move that makes a cycle is ignored. | [Movable tree][loro] |

For Workflowy and Dynalist only the public API is documented, not the storage.

The Logseq change is the closest case to ours. [The commit message][logseq-commit] says: "Finally no need to worry about parent-left conflicts and broken chain." It adds that siblings with equal keys only need new keys, "but it doesn't break UI".

I found no primary source for an outliner that uses `ltree`.

## Options that clearly do not fit

This is not a choice between the main options. It only removes variants with a known defect:

- **Linked list without one-at-a-time changes.** Nodes disappear from view, and Postgres does not notice.
- **`double precision` as fractional key.** It is used up after about 50 inserts in one place.
- **`ltree` with only node ids as labels.** It does not store the order of siblings.

## Not verified

- No SQL was run. The concurrency results marked (inferred) should be tested with two real connections before the team relies on them.
- The old code was read and partly replayed in a script, not run.
- How an error at commit reaches the caller of an Ash action.
- `ON UPDATE CASCADE` through several levels of the same table.
- How Workflowy and Dynalist store nodes, and how Notion handles two moves of the same block.
- The quality of the Elixir packages for fractional indexes.
- loro.dev blocks automated access. I read [the source of the post on GitHub][loro] instead.

## New questions for the team

1. **What does the version check cover?** Only the text, or also the place in the tree? With one version per row, a moved neighbour can cause a false conflict.
2. **When is a move "second"?** Reject it if anything in the outline changed (as Logseq does), or only if this node or its target changed?
3. **How does a command name the target?** "After node X" survives other changes better than an index.
4. **Keep the old outdent rule?** Later siblings become children. The old tests fix this rule. It costs `k` extra rows, and with `ltree` also all their descendants.
5. **Does a subtree keep its structure when it moves to another outline?** The old code flattens it.
6. **What happens to the children when two nodes with children are merged?** The old code creates two first children.
7. **Are top-level nodes stored with an empty `parent_id`, or below a root row per outline?** A root row makes the constraints simpler.

## Comparison

`d` = descendants, `k` = siblings after the node, `s` = siblings in the group. "Serialised" = one change at a time per outline.

| | Linked list | Integers, dense | Integers with gaps | Fractional index (string) | `ltree`, label = sort key |
| --- | --- | --- | --- | --- | --- |
| Insert | 1 + 0–1 | 1 + later siblings | 1 | 1 | 1 |
| Move | 1–3 | 1 + shifted siblings | 1 | 1 | 1 + `d` |
| Indent | 1–2 | 1 + `k` | 1 | 1 | 1 + `d` |
| Outdent, later siblings stay | 1–3 | 1 + `k` + later siblings of the parent | 1 | 1 | 1 + `d` |
| Outdent, old rule | 1 + `k` + 0–1 | 1 + `k` + later siblings of the parent | 1 + `k` | 1 + `k` | 1 + `d` + `k` and all their descendants |
| Delete | 1 + `d` + 0–1 | 1 + `d` + `k` | 1 + `d` | 1 + `d` | 1 + `d` |
| Subtree to another outline | 1 + `d` + 0–2 | 1 + `d` + later siblings in both | 1 + `d` | 1 + `d` | 1 + `d` |
| Extra work now and then | None | None | Renumber `s` siblings | Keys grow, rarely a problem | Keys grow |
| Writes rows of nodes nobody edited | Yes, neighbours | Yes, many siblings | Only when renumbering | No | Yes, descendants |
| Two moves, not serialised | Nodes disappear | Equal or wrong positions | Equal or wrong positions | Equal keys | Children with a dead path |
| A below B and B below A, not serialised | Cycle | Cycle | Cycle | Cycle | Both subtrees cut off |
| Serialised | Correct with cycle check | Correct with cycle check | Correct with cycle check | Correct with cycle check | Correct with cycle check |
| Cycle check | Walk up the parents | Walk up the parents | Walk up the parents | Walk up the parents | One path comparison |
| Read in Elixir | Follow the chain in each group | Sort each group | Sort each group | Sort each group | Already sorted |
| Read in SQL | Recursive, hard to read | Recursive | Recursive | Recursive, collation `C` | `ORDER BY path` |
| Postgres checks parent | Yes | Yes | Yes | Yes | No |
| Postgres checks sibling order | Partly: no double places, but loops are possible | Yes, deferrable unique | Yes, unique (deferrable for renumbering) | Yes, plain unique | Yes, plain unique |
| Fit with Ash | Deferred unique needs raw SQL | Deferrable unique needs raw SQL | Good; raw SQL only for a deferrable unique | Good; collation by hand, small or own key library | Type exists; operators need `fragment` |
| Documented users | Logseq 0.10 | Athens | Workflowy (API only) | Figma, Logseq 2.0, Loro | None found |

[repo-ex]: https://github.com/podlove/radiator/blob/55bfb66e6453f6557735aee0727b17e1bb707b3c/lib/radiator/repo.ex
[old-move]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L254-L264
[old-insert]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L77-L139
[old-container]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L340-L345
[old-split]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L422-L454
[old-merge]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L473-L513
[old-remove]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L570-L606
[old-domove]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L698-L738
[old-indent]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L745-L753
[old-outdent]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L757-L799
[old-updown]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L803-L841
[old-order]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline.ex#L862-L867
[old-list]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline/node_repository.ex#L55-L62
[old-valid-move]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline/validations.ex#L8-L39
[old-valid-tree]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline/validations.ex#L45-L103
[old-dispatch]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/outline/dispatch.ex#L99-L110
[old-app]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/lib/radiator/application.ex#L28-L29
[old-outdent-test]: https://github.com/podlove/radiator/blob/3f772a9c186825c5201edc8807447805b4ade08a/test/radiator/outline_test.exs#L1108-L1155
[figma-mp]: https://www.figma.com/blog/how-figmas-multiplayer-technology-works/
[figma-seq]: https://www.figma.com/blog/realtime-editing-of-ordered-sequences/
[move-op]: https://martin.kleppmann.com/papers/move-op.pdf
[mbe-frac]: https://madebyevan.com/algos/crdt-fractional-indexing/
[roci]: https://github.com/rocicorp/fractional-indexing#readme
[hex]: https://hex.pm/packages?search=fractional
[loro]: https://github.com/loro-dev/loro-docs/blob/fed85892aa01718072a862d29c48077d427a4e02/pages/blog/movable-tree.mdx
[notion]: https://www.notion.com/blog/data-model-behind-notion
[workflowy]: https://workflowy.com/api-reference/
[dynalist]: https://apidocs.dynalist.io/
[blocksuite]: https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/framework/store/src/model/block/types.ts#L6-L10
[athens-order]: https://github.com/athensresearch/athens/blob/b463a97a0d28cbc0a29bec55feebcbe54c20de54/src/cljc/athens/common_events/resolver/order.cljc#L66-L86
[athens-adr]: https://github.com/athensresearch/athens/blob/b463a97a0d28cbc0a29bec55feebcbe54c20de54/doc/adr/0014-atomic-graph-operations-transacting.md
[logseq-commit]: https://github.com/logseq/logseq/commit/1ec4796eff485b329c76ba7cec464129bb78071b
[logseq-old-schema]: https://github.com/logseq/logseq/blob/0.10.15/deps/db/src/logseq/db/schema.cljs#L20-L23
[logseq-schema]: https://github.com/logseq/logseq/blob/2578c835a7b08eea88c8fd26405ca486856f1433/deps/db/src/logseq/db/frontend/schema.cljs#L62-L64
[logseq-order]: https://github.com/logseq/logseq/blob/2578c835a7b08eea88c8fd26405ca486856f1433/deps/db/src/logseq/db/common/order.cljs
[logseq-dup]: https://github.com/logseq/logseq/blob/2578c835a7b08eea88c8fd26405ca486856f1433/deps/db-sync/src/logseq/db_sync/order.cljs
[logseq-stale]: https://github.com/logseq/logseq/blob/2578c835a7b08eea88c8fd26405ca486856f1433/deps/db-sync/src/logseq/db_sync/worker/handler/sync.cljs#L864-L867
[logseq-cycle]: https://github.com/logseq/logseq/blob/2578c835a7b08eea88c8fd26405ca486856f1433/deps/outliner/src/logseq/outliner/core.cljs#L1762-L1768
[logseq-outdent]: https://github.com/logseq/logseq/blob/2578c835a7b08eea88c8fd26405ca486856f1433/deps/outliner/src/logseq/outliner/core.cljs#L1883-L1895
[pg-rc]: https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED
[pg-rr]: https://www.postgresql.org/docs/18/transaction-iso.html#XACT-REPEATABLE-READ
[pg-ser]: https://www.postgresql.org/docs/18/transaction-iso.html#XACT-SERIALIZABLE
[pg-rowlock]: https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS
[pg-deadlock]: https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-DEADLOCKS
[pg-advisory]: https://www.postgresql.org/docs/18/explicit-locking.html#ADVISORY-LOCKS
[pg-search]: https://www.postgresql.org/docs/18/queries-with.html#QUERIES-WITH-SEARCH
[pg-cycle]: https://www.postgresql.org/docs/18/queries-with.html#QUERIES-WITH-CYCLE
[pg-fk]: https://www.postgresql.org/docs/18/ddl-constraints.html#DDL-CONSTRAINTS-FK
[pg-check]: https://www.postgresql.org/docs/18/ddl-constraints.html#DDL-CONSTRAINTS-CHECK-CONSTRAINTS
[pg-unique]: https://www.postgresql.org/docs/18/ddl-constraints.html#DDL-CONSTRAINTS-UNIQUE-CONSTRAINTS
[pg-references]: https://www.postgresql.org/docs/18/sql-createtable.html#SQL-CREATETABLE-PARMS-REFERENCES
[pg-deferrable]: https://www.postgresql.org/docs/18/sql-createtable.html#SQL-CREATETABLE-PARMS-DEFERRABLE
[pg-compat]: https://www.postgresql.org/docs/18/sql-createtable.html#SQL-CREATETABLE-COMPATIBILITY
[pg-exclude]: https://www.postgresql.org/docs/18/sql-createtable.html#SQL-CREATETABLE-EXCLUDE
[pg-altertable]: https://www.postgresql.org/docs/18/sql-altertable.html
[pg-collation]: https://www.postgresql.org/docs/18/collation.html#COLLATION-MANAGING-STANDARD
[pg-ltree]: https://www.postgresql.org/docs/18/ltree.html
[pg-ltree-ops]: https://www.postgresql.org/docs/18/ltree.html#LTREE-OPS-FUNCS
[pg-ltree-idx]: https://www.postgresql.org/docs/18/ltree.html#LTREE-INDEXES
[pg-ltree-src]: https://github.com/postgres/postgres/blob/0c7f4f62c144d6ec9ffc796657fb9133bff78d2e/contrib/ltree/ltree_op.c#L48-L76
[pg-numeric-src]: https://github.com/postgres/postgres/blob/0c7f4f62c144d6ec9ffc796657fb9133bff78d2e/src/backend/utils/adt/numeric.c#L10199-L10248
[ecto-collation]: https://hexdocs.pm/ecto_sql/3.15.0/Ecto.Migration.html#module-collations
[ecto-constraint]: https://hexdocs.pm/ecto_sql/3.15.0/Ecto.Migration.html#constraint/3
[ash-manual]: https://hexdocs.pm/ash_postgres/2.16.0/manual-relationships.html
