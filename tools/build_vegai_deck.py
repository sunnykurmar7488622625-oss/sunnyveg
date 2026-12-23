from pathlib import Path
import textwrap

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
from matplotlib.backends.backend_pdf import PdfPages
from matplotlib.patches import FancyBboxPatch, Circle


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "docs" / "VEGAI_HACKATHON_PRESENTATION.pdf"

GREEN = "#12372a"
GREEN_MID = "#21533e"
CREAM = "#f6f3e8"
WHITE = "#ffffff"
LIME = "#d7f0bc"
ORANGE = "#f18a55"
MUTED = "#60746a"
LINE = "#dce4d9"
PALE_GREEN = "#e4eedb"
PALE_ORANGE = "#fff2e4"
RED = "#b64a3b"


def rounded_box(ax, x, y, width, height, face=WHITE, edge=LINE, radius=0.025, lw=1.0):
    patch = FancyBboxPatch(
        (x, y),
        width,
        height,
        boxstyle=f"round,pad=0.012,rounding_size={radius}",
        facecolor=face,
        edgecolor=edge,
        linewidth=lw,
        transform=ax.transAxes,
    )
    ax.add_patch(patch)
    return patch


def wrap(text, width):
    return "\n".join(textwrap.wrap(text, width=width, break_long_words=False))


def base(title, section, number, dark=False):
    fig = plt.figure(figsize=(13.333, 7.5), facecolor=GREEN if dark else CREAM)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_axis_off()
    fg = WHITE if dark else GREEN
    muted = "#b6cbbb" if dark else MUTED
    ax.text(
        0.065,
        0.935,
        f"{section.upper()}  /  VEGAI",
        color=muted,
        fontsize=10,
        fontweight="bold",
        va="top",
        transform=ax.transAxes,
    )
    ax.text(0.935, 0.935, f"{number:02d} / 12", color=muted, fontsize=10, ha="right", va="top", transform=ax.transAxes)
    if title:
        title_size = min(27, max(19, 840 / (len(title) * 0.55)))
        ax.text(
            0.065,
            0.835,
            title,
            color=fg,
            fontsize=title_size,
            fontweight="bold",
            va="top",
            transform=ax.transAxes,
        )
    return fig, ax


def footer(ax, text, dark=False):
    ax.text(
        0.065,
        0.045,
        text,
        color="#aac0af" if dark else "#809287",
        fontsize=9,
        va="bottom",
        transform=ax.transAxes,
    )


def card(ax, x, y, w, h, title, body, icon=None, dark=False, face=None, title_size=14):
    face = face or ("#1b4433" if dark else WHITE)
    edge = "#446451" if dark else LINE
    rounded_box(ax, x, y, w, h, face, edge)
    title_color = WHITE if dark else GREEN
    body_color = "#d1dfd3" if dark else MUTED
    text_x = x + 0.025
    text_w = w - 0.05
    if icon:
        ax.add_patch(
            Circle(
                (x + 0.045, y + h - 0.055),
                0.022,
                facecolor=LIME,
                edgecolor="none",
                transform=ax.transAxes,
            )
        )
        ax.text(
            x + 0.045,
            y + h - 0.055,
            icon,
            ha="center",
            va="center",
            color=GREEN,
            fontsize=8,
            fontweight="bold",
            transform=ax.transAxes,
        )
        text_x = x + 0.08
        text_w = w - 0.105
    title_size = min(title_size, max(9, w * 40))
    ax.text(
        text_x,
        y + h - 0.035,
        title,
        color=title_color,
        fontsize=title_size,
        fontweight="bold",
        va="top",
        transform=ax.transAxes,
    )
    lines = max(18, int(w * 140))
    ax.text(
        x + 0.025,
        y + h - 0.092,
        wrap(body, lines),
        color=body_color,
        fontsize=10.4,
        va="top",
        linespacing=1.45,
        transform=ax.transAxes,
    )


def make_slide(title, section, number, cards, cols=3, dark=False, note=None):
    fig, ax = base(title, section, number, dark)
    left, right = 0.065, 0.935
    gap_x, gap_y = 0.018, 0.025
    top, bottom = 0.70, 0.14 if note else 0.105
    rows = (len(cards) + cols - 1) // cols
    width = (right - left - gap_x * (cols - 1)) / cols
    height = (top - bottom - gap_y * (rows - 1)) / rows
    for i, item in enumerate(cards):
        row, col = divmod(i, cols)
        x = left + col * (width + gap_x)
        y = top - (row + 1) * height - row * gap_y
        card(ax, x, y, width, height, **item, dark=dark)
    if note:
        rounded_box(ax, left, 0.075, right - left, 0.055, PALE_ORANGE, PALE_ORANGE, radius=0.01)
        ax.text(
            left + 0.015,
            0.102,
            wrap(note, 145),
            color="#684433",
            fontsize=9.4,
            va="center",
            transform=ax.transAxes,
        )
    footer(ax, "Prototype architecture · claims and limitations are stated on-slide.", dark)
    return fig


def flow_slide():
    fig, ax = base("One inspection, from capture to sign-off.", "Demo flow", 4)
    steps = [
        ("01", "CAPTURE", "Browser upload or HTTPS phone QR"),
        ("02", "VALIDATE", "Format, bytes, pixels, image count"),
        ("03", "ANALYZE", "Resize and request structured Gemini notes"),
        ("04", "PERSIST", "Report in SQLite; image files separately"),
        ("05", "REVIEW", "Inspect evidence; mark reviewed"),
    ]
    x0, width, gap, y, height = 0.065, 0.157, 0.026, 0.38, 0.22
    for index, (num, title, body) in enumerate(steps):
        x = x0 + index * (width + gap)
        rounded_box(ax, x, y, width, height)
        ax.text(x + 0.014, y + 0.172, num, color=GREEN_MID, fontsize=12, fontweight="bold", transform=ax.transAxes)
        ax.text(x + 0.014, y + 0.125, title, color=GREEN, fontsize=13, fontweight="bold", transform=ax.transAxes)
        ax.text(x + 0.014, y + 0.086, wrap(body, 22), color=MUTED, fontsize=9, va="top", linespacing=1.35, transform=ax.transAxes)
        if index < len(steps) - 1:
            ax.text(x + width + 0.003, y + height / 2, ">", color=GREEN_MID, fontsize=19, fontweight="bold", ha="center", va="center", transform=ax.transAxes)
    rounded_box(ax, 0.065, 0.19, 0.87, 0.105, PALE_ORANGE, PALE_ORANGE, radius=0.012)
    ax.text(
        0.083,
        0.242,
        "Individual/farmer mode asks for five photos. Batch mode can run with one and accepts up to five.",
        color="#684433",
        fontsize=12,
        va="center",
        transform=ax.transAxes,
    )
    footer(ax, "Live API: upload → start → poll status → read result")
    return fig


def architecture_slide():
    fig, ax = base("Simple, traceable boundaries.", "System architecture", 5)
    columns = [
        (0.065, 0.18, "INPUTS", [("Inspector browser", "HTML · CSS · JavaScript"), ("Phone camera", "HTTPS QR pairing · optional")]),
        (0.355, 0.27, "APPLICATION", [("Flask API", "REST · WebSocket · worker thread"), ("Inspection services", "Validate · resize · schema · rules")]),
        (0.755, 0.18, "DATA & REVIEW", [("SQLite", "Reports · metrics · history"), ("Upload folder", "Original image bytes"), ("Human reviewer", "Evidence check · sign-off")]),
    ]
    for x, w, label, nodes in columns:
        ax.text(x, 0.70, label, color=GREEN_MID, fontsize=10, fontweight="bold", transform=ax.transAxes)
        node_h = 0.115 if len(nodes) == 3 else 0.14
        for i, (name, detail) in enumerate(nodes):
            y = 0.54 - i * (node_h + 0.035)
            face = PALE_GREEN if label == "APPLICATION" else WHITE
            rounded_box(ax, x, y, w, node_h, face, LINE)
            ax.text(x + w / 2, y + node_h * 0.63, name, ha="center", color=GREEN, fontsize=12, fontweight="bold", transform=ax.transAxes)
            ax.text(x + w / 2, y + node_h * 0.27, detail, ha="center", color=MUTED, fontsize=8.5, transform=ax.transAxes)
    ax.text(0.27, 0.44, "→", color=GREEN_MID, fontsize=27, ha="center", transform=ax.transAxes)
    ax.text(0.68, 0.44, "↔", color=GREEN_MID, fontsize=27, ha="center", transform=ax.transAxes)
    rounded_box(ax, 0.37, 0.18, 0.25, 0.105, PALE_ORANGE, PALE_ORANGE)
    ax.text(0.495, 0.243, "Google Gemini Vision API", color=GREEN, fontsize=11, fontweight="bold", ha="center", transform=ax.transAxes)
    ax.text(0.495, 0.207, "Image bytes sent externally", color=MUTED, fontsize=8.5, ha="center", transform=ax.transAxes)
    ax.annotate("", xy=(0.50, 0.29), xytext=(0.50, 0.38), xycoords="axes fraction", arrowprops={"arrowstyle": "<->", "color": GREEN_MID, "lw": 1.5})
    rounded_box(ax, 0.065, 0.075, 0.87, 0.055, PALE_ORANGE, PALE_ORANGE, radius=0.01)
    ax.text(0.08, 0.102, "This is not on-device AI. SQLite stores records locally; image bytes live in the upload folder.", color="#684433", fontsize=9.2, va="center", transform=ax.transAxes)
    footer(ax, "One Flask application serves the browser and the API.")
    return fig


def cover_slide():
    fig, ax = base("", "Hackathon pitch · 10 minutes", 1, dark=True)
    ax.text(0.09, 0.72, "VEGAI", color=LIME, fontsize=14, fontweight="bold", transform=ax.transAxes)
    ax.text(0.09, 0.58, "Better checks.\nClearer decisions.", color=WHITE, fontsize=39, fontweight="bold", linespacing=1.14, transform=ax.transAxes)
    ax.text(0.09, 0.36, "A photo-first vegetable inspection workflow with structured AI observations,\nsaved history, and a human in the loop.", color="#d4e4d7", fontsize=17, linespacing=1.5, transform=ax.transAxes)
    ax.add_patch(Circle((0.78, 0.52), 0.15, facecolor="#1b4433", edgecolor=LIME, linewidth=2, transform=ax.transAxes))
    ax.text(0.78, 0.52, "V", color=LIME, fontsize=70, fontweight="bold", ha="center", va="center", transform=ax.transAxes)
    rounded_box(ax, 0.09, 0.20, 0.18, 0.055, "#d7f0bc", "#d7f0bc", radius=0.02)
    ax.text(0.18, 0.227, "WORKING PROTOTYPE", color=GREEN, fontsize=9, fontweight="bold", ha="center", va="center", transform=ax.transAxes)
    ax.text(0.09, 0.115, "Onion · Tomato · Green Chilli     |     Not a certified grading system", color="#b6cbbb", fontsize=11, transform=ax.transAxes)
    return fig


def architecture_guide_slide():
    cards = [
        {"title": "Current", "body": "Flask web/API, image validation and resize, Gemini schema reports, SQLite history, human-review state, HTTPS phone pairing.", "icon": "NOW"},
        {"title": "Not the current path", "body": "YOLO detection and segmentation helpers exist, but are not called by the active Gemini inspection workflow.", "icon": "NOTE"},
        {"title": "Next", "body": "Expert-labeled data, model evaluation, approved commodity rules, durable jobs, authentication, retention and monitoring.", "icon": "NEXT"},
    ]
    return make_slide(
        "Prototype foundation today. Validation and operations next.",
        "Roadmap",
        11,
        cards,
        cols=3,
        note="No model-accuracy, time-savings, or impact benchmark is asserted in this pitch.",
    )


def main():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    slides = [
        cover_slide,
        lambda: make_slide(
            "Produce decisions start with a visual check. Evidence often doesn't travel with it.",
            "The problem",
            2,
            [
                {"title": "Inconsistent checks", "body": "People may describe the same visible issue differently.", "icon": "01"},
                {"title": "Scattered evidence", "body": "Photos, batch context, and review status can be hard to find together.", "icon": "02"},
                {"title": "Trust gap", "body": "A score without evidence, uncertainty, or reviewer sign-off can mislead.", "icon": "03"},
            ],
        ),
        lambda: make_slide(
            "A reviewable inspection record—not a black-box grade.",
            "The solution",
            3,
            [
                {"title": "Capture", "body": "Upload 1–5 photos or pair a phone camera over HTTPS.", "icon": "CAM"},
                {"title": "Describe", "body": "Gemini returns visible traits, evidence, and uncertainty in a validated schema.", "icon": "AI"},
                {"title": "Remember", "body": "SQLite keeps the report, image metadata, progress, and history.", "icon": "DB"},
                {"title": "Review", "body": "A person checks completed visual reports and can mark them reviewed.", "icon": "HUM"},
            ],
            cols=4,
            dark=True,
        ),
        flow_slide,
        architecture_slide,
        lambda: make_slide(
            "Observations first. Claims only when supported.",
            "AI pipeline",
            6,
            [
                {"title": "Structured visual report", "body": "Vegetable type or Unknown, summary, surface observations, evidence, uncertainty, optional counts.", "icon": "JSON"},
                {"title": "Explicit boundaries", "body": "Image-only surface view. No internal condition, food-safety conclusion, measured defect area, or certified grade.", "icon": "!"},
                {"title": "No fake fallback", "body": "Provider failure becomes explicit unavailable/failed status, not a fabricated prediction.", "icon": "NO"},
                {"title": "Optional helpers ≠ active path", "body": "YOLO detection and segmentation modules exist, but current inspections call Gemini.", "icon": "ALT"},
            ],
            cols=2,
            dark=True,
        ),
        lambda: make_slide(
            "Scores are conditional—not universal truth.",
            "Scoring and guardrails",
            7,
            [
                {"title": "Supported profiles", "body": "Onion penalties: Healthy 0, Sprouted 20, Damaged 50, Rotten 100. Green Chilli: Healthy 0, Spotted 30, Wrinkled 50, Rotten 100.", "icon": "01"},
                {"title": "Formula and bands", "body": "Penalty = Σ(count × penalty) / total. Score = clamp(100 − penalty, 0, 100). A >90; B 80–90; C 70–<80; D <70.", "icon": "02"},
                {"title": "No score where unsupported", "body": "Tomato has no profile; mixed/unknown type or inconsistent/missing counts do not get a score.", "icon": "03"},
                {"title": "Human sign-off", "body": "Counts may be visual estimates, not verified detections. Review evidence and count basis.", "icon": "04"},
            ],
            cols=2,
            note="These are provisional code rules, not validated buyer standards or certified grades.",
        ),
        lambda: make_slide(
            "A small API surface powers the connected workflow.",
            "Data and API",
            8,
            [
                {"title": "Inspection lifecycle", "body": "POST upload → POST start → GET status → GET result.", "icon": "API"},
                {"title": "Records and operations", "body": "GET history, GET dashboard metrics, POST human review, GET health.", "icon": "GET"},
                {"title": "Storage", "body": "SQLite stores records and metrics; the configured upload folder holds image bytes.", "icon": "DB"},
                {"title": "Worker model", "body": "Analysis runs in a daemon thread inside Flask; jobs do not resume after restart.", "icon": "JOB"},
            ],
            cols=2,
        ),
        lambda: make_slide(
            "Build trust by making limits visible.",
            "Trust and privacy",
            9,
            [
                {"title": "Phone pairing", "body": "Reachable HTTPS required. One-use code expires after five minutes; paired session after twenty.", "icon": "TLS"},
                {"title": "Provider data", "body": "Inspection photos are sent to Google Gemini. Review provider terms before sending sensitive images.", "icon": "IMG"},
                {"title": "Deployment gap", "body": "No user authentication is configured for inspection APIs; add controls before public deployment.", "icon": "AUTH"},
            ],
            cols=3,
            dark=True,
            note="Git tracks .env and .env.example; the example has a populated credential. Rotate exposed keys, untrack .env, and blank the example.",
        ),
        lambda: make_slide(
            "Show one real path. Narrate every boundary.",
            "Hackathon demo",
            10,
            [
                {"title": "0:00 · Readiness", "body": "Open health status; verify database and model setup.", "icon": "01"},
                {"title": "0:30 · Capture", "body": "Add produce photos and batch metadata.", "icon": "02"},
                {"title": "1:00 · Inspect", "body": "Show progress and structured visual evidence.", "icon": "03"},
                {"title": "2:00 · Review", "body": "Explain uncertainty and count basis; mark reviewed.", "icon": "04"},
            ],
            cols=4,
            note="If Gemini is unavailable, demonstrate the explicit error state. Never substitute a made-up result.",
        ),
        architecture_guide_slide,
        lambda: make_slide(
            "Make each produce check easier to inspect, compare, and trust.",
            "Close",
            12,
            [
                {"title": "Now", "body": "Capture and organize visible observations.", "icon": "NOW"},
                {"title": "Next", "body": "Validate against expert-reviewed data.", "icon": "NEXT"},
                {"title": "Always", "body": "Show uncertainty. Keep people accountable.", "icon": "HUM"},
            ],
            cols=3,
            dark=True,
        ),
    ]
    with PdfPages(OUTPUT, metadata={"Title": "VegAI Hackathon Pitch", "Author": "VegAI Project"}) as pdf:
        for draw_slide in slides:
            figure = draw_slide()
            pdf.savefig(figure, facecolor=figure.get_facecolor())
            plt.close(figure)
    print(f"Created {OUTPUT}")


if __name__ == "__main__":
    main()
