# VegAI | Technology Architecture and Hackathon Guide

> **Scope note:** This guide describes the checked-in project as it exists now. It separates connected inspection features from illustrative dashboard screens and proposed future work. It does not claim food-safety certification, calibrated defect detection, or production readiness.

## 1. Product in one sentence

VegAI is a browser-based produce-inspection workspace that accepts photos, asks Google Gemini for structured, surface-visible observations, saves inspection records locally, and keeps a human reviewer in the decision loop.

## 2. What is connected today

| Area | Current implementation |
|---|---|
| Web application | Flask serves the dashboard template, static JavaScript/CSS, and the phone-capture page. |
| Main inspection | Browser uploads 1–5 images and metadata to Flask. Individual/farmer mode requires five photos; batch mode can run with one and accepts up to five. |
| Image handling | JPG/JPEG, PNG, and WebP validation; byte, pixel, dimension, and image-count limits; server-side resize before analysis. |
| Visual analysis | The active inspection service calls Gemini Vision with a Pydantic response schema. Reports identify Onion, Tomato, Green Chilli, or Unknown and contain visible observations, evidence, and uncertainty. |
| Persistence | SQLite stores inspection records, image metadata, reports, and dashboard data. Image bytes are stored separately under the configured upload folder. |
| Results | Browser polls inspection status, then reads the result and history/metrics APIs. Completed visual reports require human review. |
| Remote phone capture | HTTPS QR pairing, one-use code exchange, temporary staged photos, WebSocket notifications with status polling, and promotion into the normal inspection workflow. |
| Optional model helpers | YOLO detection and segmentation services are present and report readiness, but are not called by the active Gemini inspection path. |

The main dashboard, inspection history, live inspection form, result view, and SQLite-backed metrics have API integration. Several other template sections (for example storage sensors, sign-in/authentication, alerts, buyer verification, and disputes) use browser-side sample data or demo behavior; they are not connected backend services.

## 3. Repository map

```text
uploads/
  app.py                 Flask app factory, HTTP routes, WebSocket and job thread
  config.py              Environment-backed settings and validation
  upload.py              Image type/size checks and private per-inspection storage
  preprocessing.py       Pillow validation, OpenCV decode/resize
  vlm.py                 Gemini request and validated structured response
  inspection.py          Per-image workflow, scoring, review-required report
  calculation.py         Onion/Green Chilli characteristic metrics
  grading.py             Provisional A/B/C/D score bands
  sqlite.py              Inspection repository, history, dashboard metrics
  pairing.py             Hashed-token mobile pairing persistence and expiry
  detection.py           Optional configured YOLO detection helper
  segmentation.py        Optional mask-based defect-area helper
sunnyveg/
  templates/index.html   Main dashboard and inspection interface
  templates/mobile_camera.html
  static/app.js           Browser API integration and demo UI behavior
  static/mobile-camera.js
  static/styles.css
  static/mobile-camera.css
tests/
  test_backend_modules.py
BACKEND_API.md            Existing API and operational reference
requirements.txt          Python dependency pins
yolo11n.pt                Included generic checkpoint; not a produce-defect model
```

Generated inspection photos, the SQLite database, `.env`, and model weights are runtime/local data, not architecture documentation inputs. Do not include their contents in a presentation or commit secrets.

## 4. System architecture

```mermaid
flowchart LR
    inspector["Inspector / browser"]
    phone["Phone camera<br/>(optional HTTPS QR pairing)"]
    ui["Flask-served HTML, CSS, JS"]
    api["Flask REST API<br/>+ WebSocket events"]
    ingest["Upload validation<br/>private image storage"]
    prep["Pillow + OpenCV<br/>decode / resize"]
    gemini["Google Gemini Vision API<br/>structured visual observations"]
    rules["Validated characteristic counts<br/>score + provisional grade"]
    db[("SQLite<br/>inspection records / metrics")]
    files[("Upload folder<br/>image bytes")]
    review["Human reviewer"]

    inspector --> ui
    phone -->|"one-time code, staged photos"| api
    ui -->|"upload / status / result"| api
    api --> ingest
    ingest --> files
    ingest --> db
    api --> prep
    files --> prep
    prep -->|"JPEG bytes over network"| gemini
    gemini -->|"validated JSON report"| rules
    rules --> db
    db -->|"history / dashboard / result"| api
    api --> ui
    ui --> review
    review -->|"mark reviewed"| api
```

**Trust boundary:** image bytes are transmitted from the server to Google Gemini for analysis. SQLite is local to the configured server. Do not describe this as fully on-device or offline AI.

## 5. Inspection flow (demo narration)

```mermaid
sequenceDiagram
    actor Inspector
    participant Browser as Browser UI
    participant Flask as Flask API
    participant Storage as Upload folder + SQLite
    participant Worker as In-process worker thread
    participant Gemini as Gemini Vision
    actor Reviewer as Human reviewer

    Inspector->>Browser: Choose 1–5 photos and enter batch details
    Browser->>Flask: POST /api/inspection/upload (multipart)
    Flask->>Flask: Validate IDs, image bytes, format, dimensions and limits
    Flask->>Storage: Save image files and create uploaded record
    Flask-->>Browser: 201 + inspection_id
    Browser->>Flask: POST /api/inspection/{id}/start
    Flask-->>Browser: 202 + status/result URLs
    Flask->>Worker: Start background job
    loop Each uploaded image
        Worker->>Worker: Decode and resize within configured maximum side
        Worker->>Gemini: Send JPEG + surface-observation schema
        Gemini-->>Worker: Vegetable, notes, evidence, uncertainty, optional counts
        Worker->>Storage: Persist progress and per-image report
    end
    Browser->>Flask: Poll /status; then GET /result
    Flask-->>Browser: Saved report, score/grade if supported, review-required flag
    Reviewer->>Browser: Inspect evidence and confirm/reject observations
    Browser->>Flask: POST /review
    Flask->>Storage: Persist reviewed status and timestamp
```

### Optional phone-capture branch

1. Desktop creates a QR pairing; the one-time pairing code expires after five minutes.
2. Phone opens the HTTPS capture page, consumes the code once, and receives a short-lived bearer token.
3. Validated images are staged temporarily. Desktop receives WebSocket notifications and also polls for status.
4. Desktop selects images and promotes them into a standard uploaded inspection.
5. The existing `/start`, `/status`, and `/result` flow takes over. Pairing sessions expire after twenty minutes.

The app does not configure HTTPS, publish the server to a network, or set up a reverse proxy. Phone access requires an HTTPS origin reachable from both devices and WebSocket upgrade forwarding.

## 6. API and data flow

Core inspection routes:

| Operation | Endpoint |
|---|---|
| Readiness | `GET /api/health` |
| Upload images | `POST /api/inspection/upload` |
| Start analysis | `POST /api/inspection/{inspection_id}/start` |
| Poll progress | `GET /api/inspection/{inspection_id}/status` |
| Read report | `GET /api/inspection/{inspection_id}/result` |
| History / dashboard | `GET /api/inspection/history`, `GET /api/dashboard/metrics` |
| Human review | `POST /api/inspection/{inspection_id}/review` |
| Read original image / report QR | `GET /api/inspection/{inspection_id}/images/{image_id}`, `GET /api/inspection/{inspection_id}/qr.png` |

The inspection record is stored as JSON in SQLite; normalized image and detection tables are also maintained. Uploaded image files are stored separately. Public API records omit private filesystem paths. Upload and result QR codes serve different purposes: mobile-pairing QR starts phone capture; completed-report QR opens a saved inspection.

## 7. AI, scoring, and grading: precise claims

### Active AI path

- Gemini is prompted to report only visible surface traits for Onion, Tomato, or Green Chilli; otherwise it can return `Unknown`.
- Each observation has a label, `observed` or `uncertain` status, concern flag, description, and visual evidence.
- The response is schema-validated. Provider/model failures are surfaced as unavailable/failed states; the app does not create fallback AI predictions.
- Gemini output is an image-only assessment and is fallible. It cannot establish internal condition, food safety, defect area, or a certified grade.

### Optional detection and segmentation

- The YOLO helper requires an explicitly configured checkpoint and exact class mapping; the generic `yolo11n.pt` COCO checkpoint is not a vegetable defect model.
- The segmentation helper can calculate defect pixels only when a configured segmentation model returns usable vegetable and defect masks.
- Neither helper currently feeds the active Gemini workflow. Bounding boxes are not treated as defect-area measurements.

### Score rules actually implemented

- Characteristic-weighted scores are available only for Onion and Green Chilli when validated counts or clearly labeled estimates reconcile with the classified total.
- Onion penalties: Healthy 0, Sprouted 20, Damaged 50, Rotten 100.
- Green Chilli penalties: Healthy 0, Spotted 30, Wrinkled 50, Rotten 100.
- `weighted_defect_score = sum(count × penalty) / total_classified_items`; `quality_score = clamp(100 − weighted_defect_score, 0, 100)`.
- Current grade bands: A > 90; B 80–90 inclusive; C 70–<80; D < 70.
- Tomato has no characteristic scoring profile. Missing, inconsistent, mixed/unknown, or unsupported counts yield no score/grade.
- These are provisional software rules, not validated buyer standards or certified agricultural grades. Every completed Gemini report requires human review.

## 8. State, resilience, and privacy notes

- Uploads are checked for allowed image format, maximum bytes, minimum 64×64 dimensions, decoded pixel limit, and configured image count.
- Database errors return service-unavailable responses; invalid requests return explicit client errors.
- Analysis runs in a daemon thread inside the Flask process. It is not a durable queue and is not resumed after a server restart.
- The phone pairing code is one-use and expiring; pairing/mobile/desktop tokens are stored as hashes. Phone capture is HTTPS-only.
- Images are sent to Google Gemini. Review provider data terms before sending sensitive imagery. Keep API keys in the local `.env`, never in front-end code.
- Git currently tracks `.env` and `.env.example`. I did not inspect `.env`; `.env.example` appears to contain a populated Gemini credential rather than a placeholder. Revoke/rotate any exposed key, remove `.env` from version control, and replace the example value with an empty placeholder before sharing. This guide deliberately does not reproduce any credential.
- The app has no user-authentication system for inspection API routes. Do not deploy it publicly without adding authentication/authorization, transport security, operational controls, and a production deployment configuration.

## 9. Hackathon pitch flow (10 minutes)

1. **Hook (0:00–0:45):** inconsistent visual checks make produce decisions slow and hard to compare.
2. **Solution (0:45–1:30):** a photo-first inspection record with evidence, uncertainty, saved history, and human sign-off.
3. **Live demo (1:30–5:00):** upload photos, enter batch metadata, start Gemini inspection, show progress, open per-image observations, mark reviewed.
4. **Architecture (5:00–6:30):** browser → Flask → validation/preprocessing → Gemini → SQLite/files → reviewer.
5. **Trust (6:30–7:30):** explain uncertainty, count basis, explicit unavailable states, and no certified-grade claim.
6. **Phone flow (7:30–8:15):** if a reachable HTTPS environment is already configured, pair a phone and promote one image. Otherwise show the flow diagram; do not imply localhost QR is reachable from another device.
7. **Impact and next steps (8:15–10:00):** propose a labeled dataset, expert-reviewed standards, an evaluation set, and operational deployment hardening.

### Suggested live-demo checklist

- Confirm `/api/health`, SQLite access, Gemini key/model, network connectivity, and quota before presenting.
- Use non-sensitive, clearly framed produce photos. Do not show credentials or real private records.
- Keep a backup screenshot/video or test environment ready; if Gemini is unavailable, explain the explicit failure behavior rather than fabricating a result.
- State that the score/grade is provisional and human-reviewed. Do not interpret a missing observation as “defect-free.”

## 10. Roadmap: proposed, not implemented

1. **Data/evaluation:** consented, labeled produce images; expert adjudication; fixed train/validation/test splits; per-vegetable precision/recall and calibration.
2. **Standards:** commodity- and buyer-approved rules; validate count categories, penalties, and grade thresholds; document measurement uncertainty.
3. **Model work:** train and independently evaluate a vegetable/defect detector and segmentation model before enabling quantitative defect claims.
4. **Operations:** durable job queue, retry/idempotency policy, object storage, database migration strategy, retention/deletion policy, monitoring, rate limits, and backups.
5. **Security/accessibility:** authentication and role-based access, HTTPS/reverse proxy, CSRF/origin policy review, accessibility/localization, and privacy review for Gemini image transfer.
6. **Integration:** connect storage sensors, alerts, batch/buyer workflows, and dispute/verification records only when real services and validated data are available.

### Metrics to collect before claiming impact

Record a human-inspection baseline first. Then measure time per inspection, image rejection rate, Gemini availability/latency, reviewer agreement by category, uncertain-observation rate, score error versus expert adjudication, and completion rate. Targets should be set with stakeholders; no benchmark results are asserted here.

## 11. Run and validate

```powershell
python -m pip install -r requirements.txt
python uploads\app.py
```

Configure `.env` locally with a valid Gemini API key. The server defaults to `http://127.0.0.1:5000/`; this local HTTP URL is not remote phone-camera access.

```powershell
python -m pytest -q tests\test_backend_modules.py
node --check sunnyveg\static\app.js
```

The backend tests use temporary storage and a mocked vision service; they do not prove live Gemini connectivity or model accuracy.
