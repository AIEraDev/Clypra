# Animation API contract

This reference is for the publish and audit modes of
`clypra-animation-generator`. Re-check the route implementations before a
production mutation because API behavior can change.

## Text animations

- `GET /api/v1/text-animations?category=in|out|loop&fields=summary`
- `GET /api/v1/text-animations/:category/:id/revisions/:revisionId`
- `POST /api/v1/text-animations/upload`
- `POST /api/v1/text-animations/:category/:id/publish`

The editor may receive a summary without tracks. Full tracks come from the
immutable revision route and must be cached only after validation.

## Media animations

- `GET /api/v1/media-animations?category=in|out|combo&fields=summary`
- `GET /api/v1/media-animations/:slug/manifest`
- `GET /api/v1/media-animations/:slug/revisions/:version`
- `POST /api/v1/media-animations`
- `PATCH /api/v1/media-animations/:slug`

The media publish request is multipart and uses a JSON `payload` field plus
optional `thumbnail` and `preview` files. Verify the active revision and public
visibility after upload. `combo` is a media category; it must not silently be
treated as a text `in` or `loop` phase by API or renderer code.

## Required post-publish checks

1. Fetch the public summary for the exact category.
2. Fetch the immutable revision/manifest.
3. Compare normalized IDs, category, tracks, duration and content hash with the
   reviewed bundle.
4. Confirm preview and thumbnail URLs resolve without credentials.
5. Re-run the relevant app, Studio and API contract tests.
