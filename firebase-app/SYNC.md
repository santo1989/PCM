# Two-way sync: Laravel/MySQL (this PC) ⇄ Firestore (web app)

Both sides keep working offline; each change is sent when its side is online again.

## Firestore → MySQL: the change log
Every web write of a synced document also writes, in the SAME batch/transaction:

    users/{uid}/changes/{id}   { c: '<collection>', d: '<doc id>', op: 'set' | 'delete', at: serverTimestamp(), by: 'web' }

- `id` = `${Date.now()}-${random 6}` so documents sort roughly by time; `at` is authoritative.
- Synced collections: entries, transfers, cash, categories, budgets, stockSymbols, stockTrades, stockCash, stockDividends,
  ventureInvoices, ventureSchedules, recurring, buddyMemories. NOT logged: months (derived), settings, secrets, buddyMessages, changes.
- The PC reads `changes` ordered by `at`, fetches each named document (missing = deleted), applies it to MySQL,
  then deletes the change documents it applied. A change whose document was deleted later and re-created is applied as its current state.
- The PC never writes `changes` documents (its own writes must not come back to it).

## MySQL → Firestore: the outbox
- Eloquent model events (created/updated/deleted) of the synced models add a row to `firestore_outbox`
  (`model`, `model_id`, `op`, `created_at`) — except while the PC is applying pulled changes (a static flag).
- Raw `DB::table()` writes bypass events; the sync command also reconciles by `updated_at` (rows changed since the last
  successful push) and by comparing id sets for deletes.
- Pushing a row: read the current Firestore document (for the month-summary delta), then commit in ONE request:
  the document write (or delete) + month-summary increments (model.js `change()` ported to PHP) — never overwrite `months`.

## Ids (both directions)
- Imported/PC-made ids are deterministic: entries `e<expense_calculations.id>`, cash `h<hand_cashes.id>`,
  transfers `t<smaller hand_cashes.id of the pair>`, categories `"<categories.id>"`, budgets `<date YYYY-MM-DD>` (projected_expenses grouped by date),
  stock/venture/recurring ids as in engine/legacy.js (`t`/`k`/`d`/`v`/`s`/`x`/`m` + 6-digit id).
- Web-made documents have random ids: the PC creates the MySQL row(s) and records the pair in `firestore_links`
  (`collection`, `doc_id`, `table`, `row_id`, unique both ways). Pushing a linked row uses its recorded `doc_id`.

## Conflicts
Same record changed on both sides before a sync: the side applied last wins (pull runs before push in each cycle,
so the PC's change wins). Rare for one owner; the sync log lists each applied change.

## Credentials (PC)
`.env`: FIREBASE_SYNC_EMAIL, FIREBASE_SYNC_PASSWORD (the web app login), FIREBASE_API_KEY, FIREBASE_PROJECT_ID.
The PC signs in through the Firebase Auth REST API, so the security rules apply to it exactly as to the browser.
The refresh token is cached in storage/app (git-ignored); the password is never logged.

## When it runs
After each Laravel request that changed synced data (terminating middleware), every 30 s while the Laravel app is open
(JS heartbeat → `POST /firestore/sync`), on the "Sync now" button, and by `php artisan firestore:sync [--watch]`.
The web app needs nothing extra: Firestore's offline queue sends its writes (and their change notes) on reconnect,
and pages read fresh data on load.
