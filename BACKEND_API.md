# AI Vegetable Inspection Backend

## Status and prerequisites

The Flask API and browser integration use the existing Python environment and `requirements.txt`. Inspection records are stored in a local SQLite database using Python's standard library. Immediate image inspection uses the Gemini Vision API; it does not require custom detector weights or a labeled training dataset. The included generic COCO checkpoint is not used for vegetable-defect inference.

No annotated training dataset, custom vegetable/defect model, segmentation model, approved score formula, or grading thresholds are included. The Dataset sidebar and its static sample images are illustrative references, not labeled training data. Gemini returns visual observation notes with a concern flag. The backend calculates label image-coverage percentages and an observation-based score from those notes; these are not defect-area measurements or certified grades. Uncertain observations are marked and every report requires human review.

## Project structure

```text
uploads/
  app.py                 Flask app factory and API routes
  config.py              Environment-backed settings and validation
  pairing.py             Expiring one-time mobile camera pairing sessions
  upload.py              Image validation and secure multi-image storage
  preprocessing.py       Pillow validation and OpenCV resizing
  detection.py           Configured YOLO detection
  segmentation.py        Configured mask-based defect-area calculation
  vlm.py                 Gemini structured visual observations
  calculation.py         Supported counts and optional configured score
  grading.py             Configured A/B/C thresholds
  inspection.py          Multi-image workflow and persistence updates
  sqlite.py              SQLite inspection records, history, dashboard metrics
sunnyveg/
  templates/index.html   Existing frontend template
  templates/mobile_camera.html
  static/app.js           Live inspection/dashboard integration
  static/mobile-camera.js
  static/mobile-camera.css
tests/
  test_backend_modules.py
.env.example
requirements.txt
BACKEND_API.md
```

## Setup

1. Copy `.env.example` to `.env`. The SQLite database is created automatically at `uploads/inspection_history.sqlite3` by default; change `SQLITE_DATABASE_PATH` to select another file.
2. Keep `UPLOAD_FOLDER=uploads/inspection_images` or set another writable image-storage folder.
3. Set `GEMINI_API_KEY` in `.env` using a paid-tier Gemini API key. `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`. Never put the key in frontend code or commit `.env`.
4. Note that inspection images are sent from Flask to Google Gemini for analysis. Google says paid-tier API content is not used to improve its products; review the provider's current data terms before sending sensitive images.
5. To pair a phone, host VegAI at a phone-reachable HTTPS origin and set `MOBILE_CAMERA_PUBLIC_URL` to that origin, for example `https://vegai.example.com`. The laptop page, phone page, API, and WebSocket endpoint must be reachable through the same HTTPS host. Configure the reverse proxy to forward WebSocket upgrades. The default development server binds to `127.0.0.1`; its HTTP URL is for local development and does not provide remote phone camera access.
6. Install the dependency manifest if needed and run the local Flask server:

   ```powershell
   python -m pip install -r requirements.txt
   python uploads\app.py
   ```

   The site is served at `http://127.0.0.1:5000/`. Check `/api/health` for SQLite and model readiness.

`MAX_IMAGES_PER_INSPECTION`, file/request byte limits, maximum decoded pixels, and resized image maximum side are configurable in `.env`. Keep `.env`, API keys, and model weights private; do not commit them.

## API

All responses are JSON. Error responses have `success: false` and an `error` object containing a stable `code` and explanatory `message`. Database outages return HTTP 503; invalid input returns HTTP 400.

### `GET /api/health`

Returns SQLite, Gemini vision, detection, segmentation, score, and grade readiness. `quality_scoring.available` is true when Gemini observations can be requested or an area formula is configured; `observation_score_available` reports Gemini readiness separately. `status` is `ready` only when SQLite works and the Gemini SDK/key are configured; it does not verify key validity, quota, or network access. Detection and segmentation model status is informational and is not required for the VLM inspection workflow.

### `POST /api/inspection/upload`

Multipart form upload. Repeat the `images` field for multiple images (legacy singular `image` is also accepted). Supported metadata fields are `batchId`, `quantity` (kg), `location`, `inspector`, `inspectorRole`, and `inspectionMode`.

Success: HTTP 201 with `data.inspection_id`, `data.status: "uploaded"`, and per-image IDs and dimensions. Each inspection and stored image receives a unique generated ID/name. The endpoint validates and stores files before creating the SQLite record; if persistence fails, it removes the newly stored files.

### Remote phone camera pairing

The laptop inspection screen can create a separate, one-time camera pairing QR. This is not the completed-report QR above. Pair codes expire after five minutes, the paired session expires after twenty minutes, and raw pairing/mobile/desktop tokens are not stored in SQLite. Phone images are validated and held in a private temporary directory until the laptop promotes selected images into a normal inspection record. Promotion then uses the existing `/start`, `/status`, and `/result` workflow.

Phone camera access requires a browser secure context. Use the configured HTTPS origin on both devices; `localhost` only qualifies on the device running the browser. The app does not set up TLS, expose the laptop to the network, or configure the reverse proxy for you.

- `POST /api/mobile-pairings` creates a pairing session. Returns the one-time phone URL, QR/session identifiers, and a desktop bearer token. Responses are `no-store`.
- `POST /api/mobile-pairings/{pairing_id}/qr.png` accepts the desktop bearer token and `{"token":"..."}` JSON, and returns a private, non-cacheable PNG QR.
- `GET /mobile-camera#token=...` serves the phone capture page with its one-time code in the URL fragment (not sent in the HTTP request). It exchanges the code once at `POST /api/mobile-pairings/consume`; the response contains the short-lived mobile bearer token and is not cacheable.
- `POST /api/mobile-pairings/{pairing_id}/images` accepts one multipart `image` and the mobile bearer token. The standard image format, byte, pixel, and image-count limits apply.
- `GET /api/mobile-pairings/{pairing_id}` returns pairing status and staged image metadata to a desktop bearer token.
- `GET /api/mobile-pairings/{pairing_id}/images/{image_id}` serves a staged preview only to the matching desktop bearer token.
- `WS(S) /ws/mobile-pairings/{pairing_id}` authenticates the desktop bearer token in its first WebSocket message and relays connection/image-arrival notifications. The laptop also polls status as a fallback.
- `POST /api/mobile-pairings/{pairing_id}/promote` accepts the desktop bearer token and JSON containing selected `image_ids` plus inspection `metadata`. It creates an ordinary `uploaded` inspection record and returns its `inspection_id`; the caller then uses the existing inspection start and result endpoints.
- `DELETE /api/mobile-pairings/{pairing_id}` cancels the session and removes temporary images.

Pairing endpoints reject browser requests from origins other than the current/configured VegAI origin. Pair creation is limited to five requests per minute per client address, and each pairing accepts no more than `MAX_IMAGES_PER_INSPECTION` validated images. Tokens are bearer credentials: use HTTPS and do not share the pairing URL beyond the intended phone. CCTV RTSP ingestion is not part of this phone-camera feature.

### `POST /api/inspection/{inspection_id}/start`

Starts Gemini analysis in a background worker; `/api/inspection/analyze/{inspection_id}` is retained as an alias. Returns HTTP 202 and status/result URLs. If `GEMINI_API_KEY` is missing, returns HTTP 503 and marks the record `unavailable`. Provider failures are recorded as `failed` and surfaced in the status/result.

### `GET /api/inspection/{inspection_id}/status`

Returns persisted `status`, `progress`, timestamps, and any error. The browser polls this route once per second while a submitted inspection is processing.

### `GET /api/inspection/{inspection_id}/result`

Returns HTTP 202 while processing. Completed records contain `inspection_report.image_reports`, with per-image vegetable identification, summary, observations, and explicit `freshness_status`, `size_category`, and `uniformity_status` values when supported. `metrics.observation_label_percentages` lists the percentage of assessed images containing each note label; labels can overlap. `metrics.quality_score` is `100 −` the percentage of assessed images with at least one observation marked both `is_concern: true` and `status: observed`. `healthy_image_coverage_percentage` and `observed_concern_image_percentage` are image-coverage estimates, not healthy/defective pixel area. Freshness percentage is the share of explicitly freshness-assessed images marked fresh. Size distribution is calculated only across images with an explicit size category. `uniformity_rating_score` is the share of explicitly uniformity-assessed images marked uniform. `marketability_index_percentage` mirrors the observation-based quality score and is a rule-based index, not a sale probability. Grade thresholds default to A >= 90 and B >= 70 and can be overridden with environment variables; `metrics.grade_thresholds` returns the active thresholds. Uncertain notes and positive/neutral traits do not reduce the quality score. Legacy reports derive detail percentages only from explicit supported labels; otherwise those metrics remain unavailable. Pixel-area measurement still requires segmentation masks.

### `GET /api/inspection/{inspection_id}/images/{image_id}`

Serves an uploaded image belonging to the specified inspection for the results and history views. Both IDs must be UUIDs, and an image can only be read through its owning inspection record. The response is private and not cacheable.

### `GET /api/inspection/{inspection_id}`

Returns the stored inspection record. Private filesystem paths are omitted.

### `GET /api/inspection/{inspection_id}/qr.png`

Returns a PNG QR code for a completed inspection. Scanning the code opens the current VegAI server with that inspection report selected. Returns HTTP 404 when the record does not exist and HTTP 409 until inspection is complete.

### `POST /api/inspection/{inspection_id}/review`

Marks a completed inspection that requires human review as `reviewed` and saves the review timestamp in SQLite. Returns HTTP 409 when the inspection is not completed or does not require human review. Repeating the request for an already reviewed inspection is safe.

### `GET /api/inspection/history?limit=100`

Returns newest inspection records first, including the consolidated report and per-image observations needed to reopen a saved report. `limit` must be between 1 and 500.

### `GET /api/dashboard/metrics`

Returns SQLite-derived inspection and batch totals, total uploaded images (`total_images`), analysed images (`total_images_analyzed`), completed visual observations, counts of pending/reviewed human reviews, and a `vegetable_summary` array with inspection, analysed-image, and observation counts by supported vegetable. Detector defect counts are `null` when no quantitative detector results exist; VLM observation notes are not added to defect counts. Average quality score includes observation-coverage scores; grade counts still require configured grades.

### `DELETE /api/inspection/{inspection_id}`

Deletes the saved record and its uploaded image directory.

## Testing

Run the focused backend tests:

```powershell
python -m pytest -q tests\test_backend_modules.py
```

Check frontend JavaScript syntax if Node.js is available:

```powershell
node --check sunnyveg\static\app.js
```

Unit tests use temporary SQLite databases and a mocked vision service; they do not call Google or require an API key. For a live check, configure `GEMINI_API_KEY`, upload an image of Onion, Tomato, or Green Chilli, start processing, then poll status and read the result. A missing key or provider outage is reported explicitly; the backend does not create fallback predictions.

## Current limitations

- SQLite persistence is local to the configured database file. Existing MongoDB records are not automatically imported.
- No custom detection/segmentation weights or annotated training dataset are included. `yolo11n.pt` is an 80-class COCO model and is not treated as a vegetable-defect model.
- Gemini output is a fallible image-only assessment, not a calibrated detector, food-safety assessment, internal-quality inspection, or certified agricultural grade. An `observed` status is model-generated and still needs human review.
- Live image bytes are transmitted to Google's Gemini API; SQLite stores local inspection records/reports and image paths, while image files remain in the configured upload folder. Analysis is not entirely on-device.
- The VLM inspection route does not emit detection classes or detector counts. The existing YOLO helper is retained but is not used by this workflow; it needs a compatible trained checkpoint and explicit class map before it could be used.
- Defect area is unavailable without usable segmentation masks for each image; bounding boxes are never used as area estimates.
- The observation-coverage score is not a defect-area measurement or certified grade. A/B/C grades remain unavailable until the operator configures approved thresholds.
- The frontend polls while open; background jobs are in-process threads and are not resumed after a server restart.
- Storage sensors, buyer verification, and other unrelated demonstration screens are not connected to this inspection API.
