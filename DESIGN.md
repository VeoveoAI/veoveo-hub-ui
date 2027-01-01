# Hub UI Design

UI for Apps on the Hub: what looks and behaves the same in every App, so that no server keeps its own copy.

An App's view is one document in a sandboxed frame, whose policy loads nothing from elsewhere and which reads only its own
server. So a piece of UI cannot be a shared URL. It is text a server puts into its document when it starts, from this crate, pinned
by Git revision like any dependency.

This crate apart from the SDK, because servers that call each other must share one SDK revision. A fix here reaches each server when
that server moves its pin, and moves nothing else.

## Contents

| Piece | What it is |
|---|---|
| `APP_SCRIPT` | `veoveoApp`: the MCP Apps bridge and the host's theme, for any App |
| `gallery(title, adapter)` | The document of a gallery App |
| `gallery_file(title, adapter)` | The same in a temporary file, which a server loads at startup with `AppHtml::load` |

## The Look

An App uses the host's theme, so it matches where it is shown, and these values where the host says nothing. Any new App starts from them.

| What | Value |
|---|---|
| Colors | `--bg`, `--soft`, `--fg`, `--muted`, `--line`, `--accent`, `--danger`, each from the host's `--color-*` variable, with a light and a dark value |
| Type | The host's sans, 14 px body, 16 px semibold for where you are, 12 px muted for facts. A record's fields are 12 px monospace |
| Spacing | 16 px around the page, 14 px between things, 18 px between rows of cards |
| Corners | 10 px on cards, 8 px on controls, 14 px on a dialog |
| Controls | A 1 px `--line` border. Hover and focus show `--accent`; a chosen one is filled |
| Motion | Under 0.2 s, and none when a person asks for reduced motion |

## The Gallery

A gallery lists what a server has, with a picture of each: cards or rows, a name filter, filters by kind, folders and groups, more
pages, and a closer look with a larger picture, the previous and next item, and Open. It knows nothing of what it shows. A server
supplies an adapter, a script that calls `veoveoGallery` with:

| Field | What it says |
|---|---|
| `title` | The App's name |
| `aspect` | The cards' shape, `4 / 3` by default |
| `placeholder`, `remoteSearch`, `refresh` | The filter's words, whether the server filters by name, and whether to offer Refresh |
| `modes` | Optional `{value, label}` choices for the listing, with the first choice selected initially |
| `recheckAfter` | Optional interval in milliseconds for refreshing the visible listing, including recovery from a failed read |
| `list({at, search, cursor, mode})` | A page with `items`, `nextCursor`, `trail` for where it is, `empty` for an empty one, and optionally `pictures` already available, each `{key, mediaType, data}`. A page can override `recheckAfter` for its next check |
| `thumbnail(item, size)` | `{mediaType, data}` from a tool of the server's own, with optional `status` and `reason` |
| `thumbnails(items, size)` | Optional: in one request, a readiness result for each item. A result can carry `{mediaType, data}`, `{pending: true}`, or an explicit `status` of `pending`, `unavailable` or `error` with an optional `reason` |
| `open(item)` | The URL `ui/open-link` opens |
| `openLabel`, `related(item)` | Optional: a label or function of the item for Open, and an additional `{label, url}` destination |
| `location` | Optional: `encode(item, action)` returns the preview's query arguments, `key(arguments)` validates and identifies the item, and `resolve(arguments)` reads the exact item on entry |
| `enter(item)` | For an item with `folder`: where it leads |
| `covers(items)` | Optional, for items with `folder` and no `cover`: by one request, the items whose pictures show on each card. The server decides them; the page never searches |

An item is `{key, name, kind, about, fields, badge, group, folder, disabled, cover, into}`. `cover` is the items whose pictures show a folder, when the page already knows them. `into` is where an item's closer look can lead on to, as `Files`. `ui.kindOf(name, mediaType)` says what a file holds, by
name and then by media type.
An optional `preview: false` keeps the item's Open action and omits thumbnail
requests. The item can supply a short `previewNote` for its detail view.
`deferPreview` holds background thumbnail draws during a temporary catalog
check. An already kept picture can still appear on a provisional card. Opening
the item requests its preview.

`about` is one short fact for its card, such as its size. `fields` is the record the server holds of an item, and the closer look shows it
as it is: each value under its own name, a nested one under a dotted name such as `provenance.actingServer`. A gallery never composes a
record into a sentence, and adds nothing to what the record says.

The adapter returns the provider's `nextCursor` unchanged. Only null or an
omitted cursor ends the list. Preserve empty tokens and intermediate pages.
Check each continuation for a cycle before appending items. On failure
keep already accepted cards and expose retry. Reconcile into a fresh
cursor history and commit it only for the current request. Exercise a
repeated token, an empty page and a changed selection during reconciliation.

The next page loads as the end of the list comes near and joins what is showing.
Only the listing owner decides when a continuation is obsolete. An adapter
can return `{ restart: true }` on that page. The gallery discards the old
cards and preview, preserves search and mode, then starts at page one.
It checks for superseded requests before restarting and never retries a
restart on page one. A page can supply a plain text `notice` about coverage.
Exercise both loading more and reconciling several pages with a stale cursor.
A failed next page leaves those cards in place and offers a retry at the same
cursor. Pictures that come with a page show at once. Cards entering the visible
area ask for ready pictures in batches of up to 24, starting with the viewport
before nearby cards. Ready checks and the selected preview have reserved
capacity when background draws are busy. A pending result schedules a draw
while the card is still needed. A listing establishes the item. Its picture
may require additional grants. Each opening, including Forward and Retry,
requests the large picture from the adapter. Navigation and fields remain
usable while it loads. A refused picture leaves the metadata available
without an earlier image or explanation. A late answer cannot repaint a
different selection, even after closing and reopening the same item.
Small pictures are shared by revision-aware item identity within one
listing. Visible cards retry a temporary request
failure within a small fixed budget. Cards and their dialog distinguish loading, an available
picture, a known absence of a preview and a temporary failure. A listing
recheck updates the pages already read and retains unchanged cards
and the position of a visible card. A fresh listing invalidates old
picture results even when the same keys return. Recheck visible cards
through the usual batches and the open picture through its adapter.
Offscreen cards wait until needed. Exercise a readable item with an
unavailable picture, a delayed old answer, an independent readable
picture and recovery on the next check. A preview that drops out of the
listing can stay open only if its adapter confirms the exact key. A failed
recheck clears the previous listing and preview and offers a fresh read.
When the adapter requests periodic checks, a failed first read or recheck
also schedules the next check at the adapter's normal interval. Recover
from page one with the current filters, without restoring the old preview,
cursor or pictures. A hidden document waits. Leaving the gallery cancels
the check. Manual retry replaces the scheduled check. Exercise a repeated
failure, recovery, a late reply after navigation and an adapter without
periodic checks.
Ignore results from before navigation or a newer preview selection.
Exercise withdrawal, an independent saved preview and late answers after
the reader moves on. Refresh and
changing the gallery location replace the current document's picture cache.
Replies to earlier requests do not fill the replacement cache. An explanation
such as absence of visible geometry comes from the source. Model and scene
cards fit the whole picture inside their frame.

An adapter's `ui.go(at)` moves the gallery to a place it would list, for a server whose page holds a gallery beside something else.
The adapter calls `ui.leave()` when switching away. Both transitions
invalidate pending pages and preview lookups and dismiss the previous
selection without writing history. Navigation during connection starts
one listing. Check a delayed, off-page preview across both transitions.

Every name is a stranger's text, so it reaches the page only as text. A picture reaches it only as a `data:image/` URL.

## Preview locations

An adapter can encode an item's identity into query arguments and resolve those
arguments through its server, including for items outside the loaded pages. The
gallery consumes the host's initial tool input and subsequent history changes.
On hosts advertising `ai.veoveo/app-location`, opening a preview adds a browser
history entry and Previous or Next updates that entry. Back and Close restore
the underlying location. The adapter receives the history action with
`encode(item, action)` so it can distinguish fields to preserve on Close.
An adapter can use `ui.showsPreview(arguments)` to keep the current grid
when the requested key already has a card. Forward still resolves the
exact item as the caller, including when the grid contains that key.
Check both allowed and refused reads with a matching card in the grid.
An unchanged location retains the filter, display mode, scroll position
and focused card. Forward
and a pasted link select the same item. A URL contains stable source identities.
Images and credentials stay out of history. The adapter supplies the precise
Open label and may offer a separate destination for related files. The full
viewer and other Apps open through `ui/open-link`. Hosts using only the regular
MCP Apps bridge still support the in-frame dialog.
