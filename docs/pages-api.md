# Pages public API

Pages are available in the public API (`/api/v1/`) at two scopes, so the Plane MCP server's `page` tool works. Authenticate with an API key (`X-API-Key`).

## Endpoints

Project pages live under `/api/v1/workspaces/<slug>/projects/<project_id>/pages/`. Workspace pages live under `/api/v1/workspaces/<slug>/pages/`. Paths always end with a slash.

| Method | Path                       | Behaviour                      | Response       |
| ------ | -------------------------- | ------------------------------ | -------------- |
| GET    | `pages/`                   | List pages                     | 200, paginated |
| POST   | `pages/`                   | Create a page                  | 201, Page      |
| GET    | `pages/<page_id>/`         | Retrieve                       | 200, Page      |
| PUT    | `pages/<page_id>/`         | Update (partial)               | 200, Page      |
| DELETE | `pages/<page_id>/`         | Delete (page must be archived) | 204            |
| POST   | `pages/<page_id>/archive/` | Archive (with descendants)     | 204            |
| DELETE | `pages/<page_id>/archive/` | Unarchive (with descendants)   | 204            |

The list excludes archived pages and uses the usual cursor pagination (`per_page`, `cursor`, `next_cursor`).

## Scope and permission rules

- **Project pages.** Only active project members can use them. Writes need project role Admin or Member. A guest sees only their own pages unless the project has `guest_view_all_features`, and cannot write.
- **Workspace pages.** Any active workspace member can read them. Writes need workspace role Admin or Member. Guests are read-only.
- **Private pages** (`access=1`) are visible only to their owner. Everyone else gets 404, including on update, archive and delete.
- **Archive, unarchive and delete** are limited to the page owner or a scope admin (403 otherwise). A page must be archived before it can be deleted (400 otherwise).
- A locked page cannot be updated (400), except to unlock it: a `PUT` whose only field is `{"is_locked": false}` (same write permission as other updates). An archived page cannot be updated (400). A locked page can still be archived.
- Archive and unarchive cascade only to descendants in the same scope.
- `parent_id` must name a page in the same scope (400 otherwise) and cannot be changed after creation.
- Creating a page with an `external_id` and `external_source` that already exist in the workspace returns 409 with the existing page's `id`.

## Update semantics

`PUT` is a partial update: only the fields you send change. This matches the MCP SDK, which drops unset fields. `name` and `description_html` are required on create only.

## Content and the editor

`description_html` is sanitized on write. `description_binary` is never returned by the API.

- **Pages never opened in the editor** (no stored `description_binary`). An update that changes the HTML replaces it, and clears `description_binary` and `description_json`. The live server builds the editor document from the HTML the first time the page is opened.
- **Pages already opened in the editor** (a stored `description_binary`). An update that changes `description_html` returns 409 `{"error": "This page has been edited in the editor; replacing its content through the API is not supported yet. Update the name or other fields, or edit the content in Plane."}`. Nothing is written, including the other fields in the same request. Sending the stored HTML unchanged is allowed, so name-only and other-field updates still work.

Why the 409: the web editor keeps its own copy of each page's editor document in the browser (IndexedDB), and never clears it. If the API dropped the stored document, the live server would build a fresh one from the new HTML, and the next time someone opened the page their browser copy would merge into it. The page would show duplicated content, which would then be saved. This guard stays until the API writes content through the live server into the existing editor document.

The API does not close open editor sessions either. If someone has a never-saved page open while the API replaces its HTML, their next autosave can overwrite the API change.

## Not supported

- Collections: `collection_id` on create or update returns 400, and `collection_id` and `page_collection_id` in responses are always `null`.
- Work-item page links (listing, attaching or detaching pages on work items).

## Workspace pages and the web UI

Workspace pages are reachable only through the API for now. The web app has no screens for them until Plan B (the workspace pages UI). They do not appear in project page lists.
