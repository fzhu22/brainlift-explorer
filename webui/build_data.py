#!/usr/bin/env python3
"""
build_data.py - turn the BrainLift pipeline's markdown artifacts into structured
JSON the web UI can render as an interactive DOK knowledge tree.

For every folder under ``brainlifts/`` that contains a final ``brainlift.md`` it
extracts:
  - title / headline / owners / purpose / in-scope / out-of-scope
  - the core question, target user and the first-principles map (how the AI
    broke the problem down and the questions it asked)
  - DOK 1 facts + DOK 2 summaries grouped by source (the Knowledge Tree base)
  - DOK 3 insights and DOK 4 Spiky POVs
  - cross-links (which sources an insight rests on, which insights a SPOV
    overlaps) so the UI can show how each DOK level is built on the last
  - the experts panel
  - the canonical pipeline (which stage produced which artifact)

Outputs (in ``webui/data/``):
  - ``<slug>.json``     one file per run (optional, for server mode)
  - ``manifest.json``   the run index
  - ``data.js``         everything bundled onto ``window.__BRAINLIFTS__`` so the
                        UI works by just opening index.html (no server needed)

Run:  python webui/build_data.py
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BRAINLIFTS_DIR = ROOT / "brainlifts"
OUT_DIR = Path(__file__).resolve().parent / "data"


def folder_slug(folder: Path) -> str:
    return str(folder.relative_to(BRAINLIFTS_DIR)).replace("\\", "/")


def iso_mtime(folder: Path) -> str:
    latest = 0.0
    for p in folder.glob("*.*"):
        try:
            latest = max(latest, p.stat().st_mtime)
        except OSError:
            pass
    return datetime.fromtimestamp(latest, timezone.utc).isoformat(timespec="seconds") if latest else ""

# ---------------------------------------------------------------------------
# small text helpers
# ---------------------------------------------------------------------------

URL_RE = re.compile(r"https?://[^\s)>\]]+")


def read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except Exception:
        try:
            return path.read_text(encoding="utf-8", errors="replace")
        except Exception:
            return ""


def strip_md(text: str) -> str:
    """Light markdown -> plain text for panel display."""
    if not text:
        return ""
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = text.replace("**", "").replace("*", "")
    text = re.sub(r"\s+", " ", text).strip()
    return text


def first_url(text: str) -> str:
    m = URL_RE.search(text or "")
    return m.group(0).rstrip(".,;") if m else ""


def all_urls(text: str) -> list[str]:
    return [u.rstrip(".,;") for u in URL_RE.findall(text or "")]


def split_h2(md: str) -> dict[str, str]:
    """Split a markdown doc into a {heading: body} map keyed by '## ' headings."""
    sections: dict[str, str] = {}
    current = "_preamble"
    buf: list[str] = []
    for line in md.splitlines():
        m = re.match(r"^##\s+(.*)$", line)
        if m and not line.startswith("###"):
            sections[current] = "\n".join(buf).strip()
            current = m.group(1).strip()
            buf = []
        else:
            buf.append(line)
    sections[current] = "\n".join(buf).strip()
    return sections


def find_section(sections: dict[str, str], *keywords: str) -> str:
    for key, body in sections.items():
        low = key.lower()
        if all(k.lower() in low for k in keywords):
            return body
    return ""


def clean_list_items(body: str) -> list[str]:
    items: list[str] = []
    for line in body.splitlines():
        m = re.match(r"^\s*[-*]\s+(.*)$", line)
        if m:
            items.append(strip_md(m.group(1)))
    return [i for i in items if i]


# ---------------------------------------------------------------------------
# purpose / scope
# ---------------------------------------------------------------------------

def parse_purpose(sections: dict[str, str]) -> dict:
    body = find_section(sections, "purpose") or find_section(sections, "north star")
    out = {"northStar": "", "inScope": [], "outOfScope": ""}
    if not body:
        return out

    # North star: the first paragraph, or the text after a **Purpose ...** label.
    m = re.search(r"\*\*Purpose[^*]*\*\*\.?\s*(.+?)(?:\n\n|\n\*\*|\n###|$)", body, re.S)
    if m:
        out["northStar"] = strip_md(m.group(1))
    else:
        for para in body.split("\n\n"):
            p = strip_md(para)
            if p:
                out["northStar"] = p
                break

    # In scope / out of scope can be **labels** or ### sub-headings.
    def grab(*labels: str) -> str:
        for lab in labels:
            # ### heading form
            m = re.search(rf"^###\s*{lab}\s*$([\s\S]*?)(?=^###|\Z)", body, re.M | re.I)
            if m:
                return m.group(1).strip()
            # **label** inline form
            m = re.search(rf"\*\*{lab}[^*]*\*\*\.?\s*([\s\S]*?)(?=\*\*(?:Out of|In )|\n\n\*\*|\Z)", body, re.I)
            if m:
                return m.group(1).strip()
        return ""

    in_body = grab("In Scope", "In scope")
    out_body = grab("Out of Scope", "Out of scope")
    items = clean_list_items(in_body)
    out["inScope"] = items if items else ([strip_md(in_body)] if in_body else [])
    out_items = clean_list_items(out_body)
    out["outOfScope"] = out_items if out_items else ([strip_md(out_body)] if out_body else [])
    # audience line inside purpose (feature-organized runs)
    m = re.search(r"\*\*(?:The audience|Target user|Audience)[^*]*\*\*\.?\s*(.+?)(?:\n\n|\Z)", body, re.S | re.I)
    if m:
        out["audience"] = strip_md(m.group(1))
    return out


# ---------------------------------------------------------------------------
# core question / first-principles map / target user (from 01-*.md)
# ---------------------------------------------------------------------------

def find_facts_file(folder: Path) -> Path | None:
    for name in ("01-experts-and-facts.md", "01a-pooled-facts.md",
                 "01-ui-rationale-and-facts.md", "00-intake.md",
                 "00-source-synthesis.md"):
        p = folder / name
        if p.exists():
            return p
    hits = sorted(folder.glob("01*.md"))
    return hits[0] if hits else None


def trim_question(text: str) -> str:
    """Keep just the question itself (cut trailing notes after the first '?')."""
    if not text:
        return ""
    q = text.find("?")
    if q != -1:
        return text[:q + 1].strip()
    return text[:400].strip()


def parse_map_and_question(folder: Path) -> dict:
    out = {"coreQuestion": "", "targetUser": "", "map": [], "obviousBaseline": []}
    fp = find_facts_file(folder)
    if fp:
        md = read(fp)
        sections = split_h2(md)

        cq = find_section(sections, "core question")
        if cq:
            out["coreQuestion"] = trim_question(strip_md(cq))
        else:
            m = re.search(r"^\s*(?:Topic|Core question)\s*[:.]\s*(.+)$", md, re.M | re.I)
            if m:
                out["coreQuestion"] = trim_question(strip_md(m.group(1)))

        m = re.search(r"\*\*(?:target user|the audience|audience)\b[^*]*\*\*\.?\s*(.+)", md, re.I)
        if m:
            out["targetUser"] = strip_md(m.group(1))[:600]
        else:
            m = re.search(r"^\s*(?:target user|audience)\s*[:.]\s*(.+)$", md, re.M | re.I)
            if m:
                out["targetUser"] = strip_md(m.group(1))[:600]

        map_body = find_section(sections, "first-principles map") or find_section(sections, "first principles map")
        if map_body:
            out["map"] = parse_map_items(map_body)

    # obvious baseline lives in 02-summary-insights.md
    for name in ("02-summary-insights.md", "02b-insights-validated.md"):
        p = folder / name
        if p.exists():
            md = read(p)
            m = re.search(r"obvious baseline[^\n]*[:.]?\s*([\s\S]{0,800}?)(?:\n\n|\Z)", md, re.I)
            if m:
                bl = clean_list_items(m.group(1)) or [strip_md(m.group(1))]
                out["obviousBaseline"] = [b for b in bl if b][:5]
            break
    return out


def parse_map_items(body: str) -> list[dict]:
    items: list[dict] = []
    # numbered list: "1. **Name** - description"
    for m in re.finditer(r"^\s*\d+\.\s+(.*)$", body, re.M):
        raw = m.group(1)
        name_m = re.match(r"\*\*(.+?)\*\*\s*[-—:]?\s*(.*)$", raw)
        if name_m:
            name, desc = name_m.group(1), name_m.group(2)
        else:
            parts = re.split(r"\s*[-—:]\s*", raw, maxsplit=1)
            name, desc = parts[0], (parts[1] if len(parts) > 1 else "")
        items.append({"component": strip_md(name), "detail": strip_md(desc)})
    if not items:  # fall back to bullet list
        for it in clean_list_items(body):
            parts = re.split(r"\s*[-—:]\s*", it, maxsplit=1)
            items.append({"component": parts[0], "detail": parts[1] if len(parts) > 1 else ""})
    return items


# ---------------------------------------------------------------------------
# DOK 2 knowledge tree: categories -> sources -> facts + summary
# ---------------------------------------------------------------------------

def parse_dok2(sections: dict[str, str]) -> list[dict]:
    body = ""
    for key, val in sections.items():
        if "knowledge tree" in key.lower() or re.search(r"\bdok\s*2\b", key.lower()):
            body = val
            break
    if not body:
        return []

    categories: list[dict] = []
    cur_cat: dict | None = None
    cur_sub: str = ""

    lines = body.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        # category: ### heading
        cm = re.match(r"^###\s+(.*)$", line)
        if cm and not line.startswith("####"):
            cur_cat = {"name": strip_md(re.sub(r"^Category\s+", "", cm.group(1))), "sources": []}
            categories.append(cur_cat)
            cur_sub = ""
            i += 1
            continue
        # sub-category: #### heading, or "- **Subcategory ...**"
        sm = re.match(r"^####\s+(.*)$", line)
        if sm:
            cur_sub = strip_md(sm.group(1))
            i += 1
            continue
        subm = re.match(r"^\s*[-*]\s+\*\*Subcategory[^:]*:\s*(.*?)\*\*", line)
        if subm:
            cur_sub = strip_md(subm.group(1))
            i += 1
            continue
        # source: a bullet "- Source: ..." OR a bold paragraph "**Source:** ..."
        # (the standard Nessie DOK 2 format), possibly preceded by a #### subcategory.
        srcm = (re.match(r"^\s*[-*]\s+\*?\*?Source\b\s*[—:\-]*\s*(.*)$", line)
                or re.match(r"^\s*\*\*Source\b[^*]*\*\*\s*(.*)$", line))
        if srcm:
            # gather this source's lines (until next source/heading)
            block = [srcm.group(1)]
            j = i + 1
            while j < len(lines):
                nxt = lines[j]
                if (re.match(r"^\s*[-*]\s+\*?\*?Source\b", nxt)
                        or re.match(r"^\s*\*\*Source\b", nxt)
                        or re.match(r"^#{3,4}\s+", nxt)):
                    break
                block.append(nxt)
                j += 1
            src = parse_source_block("\n".join(block))
            if cur_cat is None:
                cur_cat = {"name": "Sources", "sources": []}
                categories.append(cur_cat)
            src["subcategory"] = cur_sub
            # the #### subcategory heading is a cleaner label than a long list of link
            # titles, so use it when the parsed name is empty or link-dump long.
            if cur_sub and (not src["name"] or len(src["name"]) > 80):
                src["name"] = cur_sub
            cur_cat["sources"].append(src)
            i = j
            continue
        i += 1

    categories = [c for c in categories if c["sources"]]
    if not categories:  # condensed format: each ### block is one combined source
        categories = parse_dok2_condensed(body)
    if not categories:  # very condensed: top-level "- **A. Name**: text" bullets
        categories = parse_dok2_bullets(body)
    return categories


def parse_dok2_bullets(body: str) -> list[dict]:
    """Fallback for the condensed 02-summary format where the DOK 2 tree is a flat
    bullet list like ``- **A. Autonomous discovery**: <one-line synthesis>``."""
    sources: list[dict] = []
    for m in re.finditer(r"^\s*[-*]\s+\*\*(.+?)\*\*\s*[:—-]?\s*(.*)$", body, re.M):
        name_raw = strip_md(m.group(1))
        name = re.sub(r"^([A-Za-z]|\d+)[.\)]\s+", "", name_raw).strip() or name_raw
        text = m.group(2)
        if not strip_md(text):
            continue
        sources.append({
            "name": name[:200] or "Source",
            "facts": split_facts(text),
            "summary": "",
            "links": all_urls(text),
            "subcategory": "",
        })
    return [{"name": "Knowledge Tree", "sources": sources}] if sources else []


def extract_dok_block(block: str, level: int, stop_labels: str) -> str:
    """Extract a DOK block without mistaking a fact's first colon for label syntax."""
    # Standard Nessie labels are standalone lines and may be bold, bulleted, and
    # written with or without a trailing colon (for example,
    # ``**DOK 1 - Facts**`` and ``- **DOK 1 - Facts:**``).
    standalone = re.search(
        rf"(?:^|\n)\s*(?:[-*]\s+)?\*{{0,2}}DOK\s*{level}\b[^\n]*\n"
        rf"(.*?)(?=\n\s*(?:[-*]\s+)?\*{{0,2}}(?:{stop_labels})|\Z)",
        block,
        re.S | re.I,
    )
    if standalone:
        return standalone.group(1)

    # Retain compatibility with compact inline labels, where the colon is part
    # of the label rather than a URL or another colon inside the first fact.
    inline = re.search(
        rf"DOK\s*{level}\b[^:\n]*:\s*(.*?)(?=\*{{0,2}}(?:{stop_labels})|\Z)",
        block,
        re.S | re.I,
    )
    return inline.group(1) if inline else ""


def parse_dok2_condensed(body: str) -> list[dict]:
    """Fallback for runs where each ### heading is a source block with inline
    'DOK 1 - Facts / DOK 2 - Summary / Link' bullets (no per-source lines)."""
    heads = list(re.finditer(r"^#{3,4}\s+(.*)$", body, re.M))
    sources: list[dict] = []
    for i, h in enumerate(heads):
        name = re.sub(r"^(Category\s*)?\d+[.\)]?\s*[—-]?\s*", "", h.group(1))
        name = strip_md(name).strip()
        start = h.end()
        end = heads[i + 1].start() if i + 1 < len(heads) else len(body)
        block = body[start:end]
        facts_txt = extract_dok_block(block, 1, r"DOK\s*2\b|Link\b")
        summary = strip_md(extract_dok_block(block, 2, r"Link\b"))
        if not facts_txt and not summary:
            continue
        sources.append({
            "name": name[:200] or "Source",
            "facts": split_facts(facts_txt),
            "summary": summary,
            "links": all_urls(block),
            "subcategory": "",
        })
    return [{"name": "Knowledge Tree", "sources": sources}] if sources else []


def parse_source_block(block: str) -> dict:
    block = block.strip()
    # name = up to the first "DOK 1"/"DOK 2"/"Link"/period-with-cap; keep tidy
    name = block
    m = re.split(r"\*?\*?DOK\s*1\b|\bDOK\s*2\b|\bLink\b", block, maxsplit=1)
    if m:
        name = m[0]
    name = strip_md(name).strip(" .—-:*")
    name = re.sub(r"^\*+", "", name).strip()
    name = name.rstrip(".")

    facts_txt = extract_dok_block(block, 1, r"DOK\s*2\b|Link\b")
    summary = strip_md(extract_dok_block(block, 2, r"Link\b"))

    facts = split_facts(facts_txt)
    links = all_urls(block)
    return {
        "name": name[:200] or "Source",
        "facts": facts,
        "summary": summary,
        "links": links,
    }


def split_facts(text: str) -> list[str]:
    if not text or not text.strip():
        return []
    # 1) standard DOK 1 bullet list: one fact per "- " / "* " / "\u2022 " line
    bullets = re.findall(r"(?m)^\s*[-*\u2022]\s+(.*\S)\s*$", text)
    parts = [re.sub(r"\s+", " ", strip_md(b)).strip() for b in bullets]
    parts = [p for p in parts if len(p) > 3]
    if parts:
        return parts[:16]
    # 2) fallback: a single blob split on '; '
    flat = re.sub(r"\s+", " ", strip_md(text)).strip()
    parts = [p.strip() for p in re.split(r";\s+", flat) if len(p.strip()) > 3]
    return parts[:16] if parts else ([flat] if flat else [])


# ---------------------------------------------------------------------------
# DOK 3 insights
# ---------------------------------------------------------------------------

def parse_insights(sections: dict[str, str]) -> list[dict]:
    body = ""
    for key, val in sections.items():
        if re.search(r"\bdok\s*3\b", key.lower()) or key.lower().strip() == "insights":
            body = val
            break
    if not body:
        return []

    insights: list[dict] = []
    # blocks that start with **Insight N ...** where N is a number OR a tagged id
    # like "V1"/"A2" (validated-insight labels used by some runs).
    matches = list(re.finditer(r"\*\*Insight\s+([A-Za-z]*\d+)\b(.*?)\*\*", body))
    for idx, mt in enumerate(matches):
        dm = re.search(r"\d+", mt.group(1))
        num = int(dm.group()) if dm else idx + 1
        start = mt.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(body)
        chunk = body[start:end].strip()
        header_tail = mt.group(2)  # e.g. " - Title." or " (TAG):"
        tags = re.findall(r"\(([A-Z][A-Z0-9 /\-]+)\)", header_tail)
        tail = re.sub(r"\([^)]*\)", "", header_tail)  # drop the (TAG) group
        title = strip_md(tail).strip(" .:-—")

        # separate the citation tail (Rests on / Cites / Sources / Draws on)
        rests = ""
        rm = re.search(r"\*?\*?(?:Rests on|Cites|Sources|Draws on)\*?\*?\s*:?\s*(.+)$", chunk, re.S | re.I)
        if rm:
            rests = rm.group(1)
        else:
            rm = re.search(r"\(([^()]*\d{4}[^()]*)\)\s*$", chunk)  # trailing (..) citation
            if rm:
                rests = rm.group(1)
        # display text without the trailing meta fields (Value / Cites / ...)
        body_txt = re.split(r"\*\*(?:Value|Cites|Sources|Rests on|Draws on)\b", chunk, maxsplit=1)[0]
        text = strip_md(body_txt)
        if not title:  # headers like "**Insight N:**" carry the title in the body
            title = text.split(". ")[0][:120]
        spov_refs = [int(x) for x in re.findall(r"SPOVs?\s+(\d+)", chunk)]
        # also "SPOVs 1, 2, 5" lists
        for lst in re.findall(r"SPOVs?\s+([\d,\s and]+)", chunk):
            spov_refs += [int(x) for x in re.findall(r"\d+", lst)]
        insights.append({
            "id": f"i{num}",
            "num": num,
            "title": title[:160],
            "text": text,
            "tags": [t.strip() for t in tags],
            "restsOn": strip_md(rests),
            "spovRefs": sorted(set(spov_refs)),
        })
    return insights


# ---------------------------------------------------------------------------
# DOK 4 spiky POVs
# ---------------------------------------------------------------------------

SPOV_FIELDS = [
    ("spikyRelativeTo", r"Spiky relative to"),
    ("nonObviousAngle", r"The non-obvious angle"),
    ("elaboration", r"Elaboration"),
    ("feature", r"Feature"),
    ("statusQuo", r"Status quo[^:]*"),
    ("whyItWins", r"Why the change wins"),
    ("audienceFit", r"Audience fit"),
    ("prediction", r"Prediction[^:]*|Disconfirmer"),
    ("howToResolve", r"How to resolve it"),
    ("validation", r"Validation|Testing verdict"),
]


def parse_spovs(sections: dict[str, str]) -> list[dict]:
    body = ""
    for key, val in sections.items():
        if re.search(r"\bdok\s*4\b", key.lower()) or "spiky point" in key.lower():
            body = val
            break
    if not body:
        return []

    # Match a SPOV header line in any of the observed shapes and take the assertion
    # as the rest of the line (strip_md later removes any inline ** markers):
    #   **Spiky POV 1: assertion**            (assertion inside the bold)
    #   **Spiky POV 2 (Validated):** assertion (assertion after the bold)
    #   #### Spiky POV 1 (Strong): assertion   (plain heading)
    header_re = re.compile(
        r"^(?:#{2,4}\s*)?\*{0,2}\s*Spiky POV\s+(\d+)\s*(?:\(([^)]*)\))?\s*[:—-]?\s*\*{0,2}\s*(.*)$",
        re.M,
    )
    # track the current "### Feature X" grouping and "### TIER" banners
    feature = ""
    tier_banner = ""
    spovs: list[dict] = []
    headers = list(header_re.finditer(body))

    # pre-index feature / tier banner positions
    banners = []
    for m in re.finditer(r"^###\s+(.*)$", body, re.M):
        banners.append((m.start(), strip_md(m.group(1))))

    for idx, hm in enumerate(headers):
        num = int(hm.group(1))
        tier_paren = (hm.group(2) or "").strip()
        assertion = strip_md(hm.group(3)).strip(" —-:")
        start = hm.end()
        end = headers[idx + 1].start() if idx + 1 < len(headers) else len(body)
        # the header could be a "**...**" that also swallowed the assertion after **; grab following block
        chunk = body[start:end]
        # stop before any trailing sub-heading (tier banner, feature, or "### Verdict")
        cut = re.search(r"\n#{3,4}\s", chunk)
        if cut:
            chunk = chunk[:cut.start()]

        # find nearest preceding banner for feature-group and tier context
        feat = ""
        tanner = ""
        for pos, txt in banners:
            if pos < hm.start():
                fm = re.match(r"^Feature\s*\d*\s*[-—:]*\s*(.*)$", txt, re.I)
                if fm:
                    feat = fm.group(1)
                tm = re.match(r"^(Validated|Strong|Weak|Promising)\b", txt, re.I)
                if tm:
                    tanner = tm.group(1).title()

        tier = parse_tier(tier_paren) or tanner or parse_tier(assertion)
        fields = parse_spov_fields(chunk)
        insight_refs = parse_insight_refs(chunk + " " + assertion)
        testing = parse_testing(fields.get("validation", ""))

        spovs.append({
            "id": f"s{num}",
            "num": num,
            "tier": tier or "Candidate",
            "assertion": assertion,
            "feature": fields.get("feature", "") or feat,
            "featureGroup": strip_md(feat),
            "spikyRelativeTo": fields.get("spikyRelativeTo", ""),
            "nonObviousAngle": fields.get("nonObviousAngle", ""),
            "elaboration": fields.get("elaboration", "") or fields.get("whyItWins", ""),
            "whyItWins": fields.get("whyItWins", ""),
            "statusQuo": fields.get("statusQuo", ""),
            "audienceFit": fields.get("audienceFit", ""),
            "prediction": fields.get("prediction", ""),
            "howToResolve": fields.get("howToResolve", ""),
            "validation": fields.get("validation", ""),
            "testing": testing,
            "insightRefs": insight_refs,
        })
    return spovs


def parse_tier(text: str) -> str:
    m = re.search(r"\b(Validated|Strong|Weak|Promising)\b", text or "", re.I)
    return m.group(1).title() if m else ""


def parse_spov_fields(chunk: str) -> dict:
    # Build a combined alternation to locate field starts.
    labels = "|".join(f"(?:{pat})" for _, pat in SPOV_FIELDS)
    label_re = re.compile(rf"(?:^|\n)\s*\*?\*?({labels})\*?\*?\s*[:—-]\s*", re.I)
    marks = list(label_re.finditer(chunk))
    out: dict[str, str] = {}
    for i, mk in enumerate(marks):
        label = mk.group(1).lower()
        start = mk.end()
        end = marks[i + 1].start() if i + 1 < len(marks) else len(chunk)
        val = strip_md(chunk[start:end])
        key = None
        for k, pat in SPOV_FIELDS:
            if re.fullmatch(pat, mk.group(1), re.I) or re.match(pat, mk.group(1), re.I):
                key = k
                break
        if key and val and key not in out:
            out[key] = val
    # if no labels matched, treat the whole chunk as elaboration
    if not out:
        txt = strip_md(chunk)
        if txt:
            out["elaboration"] = txt
    return out


def parse_insight_refs(text: str) -> list[int]:
    refs: list[int] = []
    for lst in re.findall(r"[Ii]nsights?\s+([\d,\s and]+)", text):
        refs += [int(x) for x in re.findall(r"\d+", lst)]
    for lst in re.findall(r"[Dd]raws on Insights?\s+([\d,\s and]+)", text):
        refs += [int(x) for x in re.findall(r"\d+", lst)]
    return sorted(set(refs))


def parse_testing(validation: str) -> dict:
    out = {"test1": "", "test2": "", "test3": ""}
    if not validation:
        return out
    for n in (1, 2, 3):
        m = re.search(rf"Test\s*{n}\s*[—:\-]?\s*([^.;]*(?:PASS|FAIL|WEAK|HOLDS[^.;]*|dispute[^.;]*|split[^.;]*|nod[^.;]*|CONTESTED|SUPPORTED|PENDING|ESTABLISHED)[^.;]*)", validation, re.I)
        if m:
            out[f"test{n}"] = strip_md(m.group(1))[:180]
    return out


# ---------------------------------------------------------------------------
# experts
# ---------------------------------------------------------------------------

def parse_experts(sections: dict[str, str]) -> list[dict]:
    body = find_section(sections, "experts")
    if not body:
        return []
    experts: list[dict] = []
    # split into entries: lines that begin with **Name** or "N. **Name**"
    entry_re = re.compile(r"(?:^|\n)(?:\d+\.\s*)?\*\*(.+?)\*\*", re.M)
    marks = list(entry_re.finditer(body))
    for i, mk in enumerate(marks):
        name = strip_md(mk.group(1)).strip(" -—:")
        if not name or name.lower() in ("who", "focus", "why follow", "where"):
            continue
        start = mk.end()
        end = marks[i + 1].start() if i + 1 < len(marks) else len(body)
        chunk = body[start:end].replace("**", "")  # de-bold so `**Focus:**` labels parse

        def field(*labels: str) -> str:
            for lab in labels:
                m = re.search(rf"{lab}\s*[:—-]\s*(.*?)(?:\*\*|\n\n|(?:Who|Focus|Why Follow|Where)\s*[:—-]|\Z)", chunk, re.S | re.I)
                if m:
                    return strip_md(m.group(1)).strip(" .;")
            return ""

        experts.append({
            "name": name[:120],
            "who": field("Who"),
            "focus": field("Focus"),
            "whyFollow": field("Why Follow", "Why follow"),
            "where": first_url(chunk),
        })
    # de-dupe by name, keep richest
    seen: dict[str, dict] = {}
    for e in experts:
        if e["name"] not in seen or len(json.dumps(e)) > len(json.dumps(seen[e["name"]])):
            seen[e["name"]] = e
    return list(seen.values())


# ---------------------------------------------------------------------------
# cross-links: insight -> source, spov -> insight
# ---------------------------------------------------------------------------

STOP = {"the", "and", "for", "with", "that", "this", "from", "are", "was", "not",
        "but", "you", "your", "its", "per", "via", "onto", "into", "over", "than",
        "dok", "spov", "insight", "insights", "source", "facts", "summary", "link"}


def tokens(text: str) -> set[str]:
    words = re.findall(r"[A-Za-z][A-Za-z\-']{3,}", text or "")
    return {w.lower() for w in words if w.lower() not in STOP}


def link_insights_to_sources(insights: list[dict], categories: list[dict]) -> list[dict]:
    # index each source by its name tokens (most distinctive) AND its fact/summary
    # tokens, so thematically-named sources still match an insight's content.
    sources = []
    for ci, cat in enumerate(categories):
        for si, src in enumerate(cat["sources"]):
            sid = f"src-{ci}-{si}"
            src["id"] = sid
            name_tok = tokens(src["name"])
            body_tok = tokens(" ".join(src.get("facts", [])) + " " + (src.get("summary") or ""))
            sources.append((sid, name_tok, body_tok))

    edges = []
    for ins in insights:
        it = tokens((ins.get("restsOn") or "") + " " + ins["text"])
        scored = []
        for sid, name_tok, body_tok in sources:
            name_ov = it & name_tok
            body_ov = it & body_tok
            strong = {t for t in name_ov if len(t) >= 5}          # proper-noun / author match
            score = len(name_ov) * 2 + len(strong) * 2 + len(body_ov)
            if score > 0:
                scored.append((score, sid))
        scored.sort(reverse=True)
        matched = [sid for sc, sid in scored if sc >= 4][:5]       # good matches, capped
        if not matched and scored:
            matched = [scored[0][1]]                               # never leave an insight unlinked
        ins["sourceRefs"] = matched
        for sid in matched:
            edges.append({"from": sid, "to": ins["id"]})
    return edges


def build_graph(run: dict) -> dict:
    nodes: list[dict] = []
    edges: list[dict] = []

    # tier 0: sources (DOK 1-2)
    for cat in run["dok2"]:
        for src in cat["sources"]:
            nodes.append({
                "id": src["id"],
                "type": "source",
                "tier": 1,
                "label": src["name"],
                "category": cat["name"],
                "factCount": len(src["facts"]),
            })

    # tier 2: insights (DOK 3)
    for ins in run["insights"]:
        nodes.append({
            "id": ins["id"], "type": "insight", "tier": 2,
            "label": ins["title"] or f"Insight {ins['num']}", "num": ins["num"],
        })

    # tier 3: spovs (DOK 4)
    for sp in run["spovs"]:
        nodes.append({
            "id": sp["id"], "type": "spov", "tier": 3,
            "label": sp["assertion"][:90], "num": sp["num"], "spovTier": sp["tier"],
        })

    # apex: the core question
    nodes.append({"id": "apex", "type": "apex", "tier": 4,
                  "label": run["coreQuestion"] or run["title"]})

    # insight -> source edges (already computed)
    edges += run.pop("_insightSourceEdges", [])

    # spov -> insight edges
    valid_inseq = {i["num"]: i["id"] for i in run["insights"]}
    for sp in run["spovs"]:
        refs = sp.get("insightRefs", [])
        # also pull reverse refs from insights that name this spov
        for ins in run["insights"]:
            if sp["num"] in ins.get("spovRefs", []):
                refs.append(ins["num"])
        refs = sorted(set(refs))
        linked = False
        for r in refs:
            if r in valid_inseq:
                edges.append({"from": valid_inseq[r], "to": sp["id"]})
                linked = True
        # apex edge
        edges.append({"from": sp["id"], "to": "apex"})
        if not linked and run["insights"]:
            # content fallback: many runs don't cite insights inside each SPOV, so score
            # every insight against the SPOV's text and link the best matches, always
            # keeping at least one so no SPOV is orphaned above the insight tier.
            sp_tokens = tokens(sp["assertion"] + " " + sp.get("elaboration", ""))
            scored = []
            for ins in run["insights"]:
                ov = len(tokens(ins["title"] + " " + ins.get("text", "")) & sp_tokens)
                if ov:
                    scored.append((ov, ins["id"]))
            scored.sort(reverse=True)
            keep = [iid for ov, iid in scored if ov >= 2][:4] or ([scored[0][1]] if scored else [])
            for iid in keep:
                edges.append({"from": iid, "to": sp["id"]})

    return {"nodes": nodes, "edges": edges}


# ---------------------------------------------------------------------------
# pipeline (canonical; annotated with which artifacts this run produced)
# ---------------------------------------------------------------------------

PIPELINE = [
    {"step": "Setup", "dok": "—", "agents": ["orchestrator"],
     "artifact": "01-experts-and-facts.md",
     "desc": "State the core question and target user, then break the problem into a first-principles map: every component and the base + adjacent disciplines it rests on. This seeds every researcher."},
    {"step": "Research (parallel, cross-family)", "dok": "DOK 1", "agents": [
        "researcher-foundations", "researcher-advocate", "researcher-adversary",
        "researcher-cartographer", "researcher-frontier", "researcher-edge", "researcher-market?"],
     "artifact": "01-experts-and-facts.md",
     "desc": "Six+ researchers on different model families gather raw, verifiable DOK 1 facts from the ground up (foundations, evidence for/against, neutral landscape, industry, bleeding edge)."},
    {"step": "Citation gate", "dok": "DOK 1", "agents": ["citation-checker"],
     "artifact": "01b-citations.md",
     "desc": "Every fact must resolve to a real primary source. Unsupported, miscited or hallucinated facts are dropped to the reject log."},
    {"step": "Expert-signal scan", "dok": "DOK 1", "agents": ["researcher-frontier"],
     "artifact": "01c-expert-signals.md",
     "desc": "Harvest named experts' recent public positions as attributed, opinion-tagged facts — prime material for spiky POVs."},
    {"step": "Synthesize", "dok": "DOK 2 + 3", "agents": ["synthesizer"],
     "artifact": "02-summary-insights.md",
     "desc": "Organize verified facts into the DOK 2 Knowledge Tree, then forge DOK 3 insights: novel cross-domain connections that bridge at least two areas of the map."},
    {"step": "Critique rounds (isolated, cross-family)", "dok": "DOK 3", "agents": [
        "skeptic-validator", "red-teamer", "domain-expert-cogsci", "domain-expert-mas"],
     "artifact": "02b-insights-validated.md",
     "desc": "Skeptic, red-teamer and two domain experts attack each insight in isolation. An originality screen cuts anything a generalist would already know."},
    {"step": "Generate SPOV candidates", "dok": "DOK 4", "agents": ["spov-generator"],
     "artifact": "03-spov-candidates.md",
     "desc": "Overlap validated insights (at least two, from different areas) into 8-12 candidate Spiky POVs, each naming its concrete feature and disconfirmer."},
    {"step": "SPOV Testing Protocol (the gate)", "dok": "DOK 4", "agents": [
        "spov-spikiness-tester x3", "red-teamer", "citation-checker"],
     "artifact": "04-spov-validation.md",
     "desc": "Three tests, cheapest first: (1) cold spikiness on different families, (2) adversarial crux + retreat-resistance + reach, (3) verify the crux against primary sources. Tiers come only from the gate."},
    {"step": "Assemble", "dok": "DOK 1-4", "agents": ["editor"],
     "artifact": "brainlift.md",
     "desc": "A separate editor curates every surviving SPOV into a depth-gated, feature-organized menu in the Nessie format and writes the Purpose and Headline."},
]


def annotate_pipeline(folder: Path) -> list[dict]:
    steps = []
    for s in PIPELINE:
        art = s["artifact"]
        present = (folder / art).exists() or bool(list(folder.glob(art.replace(".md", "*"))))
        steps.append({**s, "present": present})
    return steps


# ---------------------------------------------------------------------------
# intermediate artifacts (for LIVE runs, before brainlift.md exists)
# ---------------------------------------------------------------------------

def parse_intermediate_synthesis(folder: Path) -> tuple[list[dict], list[dict]]:
    """DOK 2 tree + DOK 3 insights from 02-summary-insights.md / 02b-*.md."""
    dok2: list[dict] = []
    insights: list[dict] = []
    p2 = folder / "02-summary-insights.md"
    if p2.exists():
        s2 = split_h2(read(p2))
        dok2 = parse_dok2(s2)
        insights = parse_insights(s2)
    p2b = folder / "02b-insights-validated.md"
    if p2b.exists():
        iv = parse_insights({"dok 3 insights": read(p2b)})
        if iv:
            insights = iv
    return dok2, insights


def parse_spov_candidates(folder: Path) -> list[dict]:
    """Candidate SPOVs from 03-spov-candidates.md (pre-gate; tier = Candidate)."""
    p = folder / "03-spov-candidates.md"
    if not p.exists():
        return []
    md = read(p)
    heads = list(re.finditer(
        r"^#{2,4}\s*(?:Candidate\s+)?(?:Spiky POV|SPOV)\s+(\d+)\s*(?:\(([^)]*)\))?\s*[—:\-]*\s*(.*)$",
        md, re.M | re.I))
    spovs: list[dict] = []
    for idx, h in enumerate(heads):
        num = int(h.group(1))
        start = h.end()
        end = heads[idx + 1].start() if idx + 1 < len(heads) else len(md)
        chunk = md[start:end]

        def fld(*labels: str) -> str:
            for lab in labels:
                m = re.search(
                    rf"^\s*\*?\*?{lab}\*?\*?\s*[:—-]\s*(.+?)"
                    r"(?=^\s*\*?\*?[A-Z][A-Za-z0-9 /()]+\*?\*?\s*[:—-]|\n#{2,4}\s|\Z)",
                    chunk, re.S | re.M | re.I)
                if m:
                    return strip_md(m.group(1))
            return ""

        assertion = fld("Assertion") or strip_md(h.group(3))
        im = re.search(r"^\s*\*?\*?Insights?\*?\*?\s*[:—-]\s*(.+)$", chunk, re.M | re.I)
        insight_refs = sorted({int(x) for x in re.findall(r"I\s*(\d+)", im.group(1))}) if im else []
        spovs.append({
            "id": f"s{num}", "num": num,
            "tier": parse_tier(h.group(2) or "") or "Candidate",
            "assertion": assertion,
            "feature": fld("Feature"), "featureGroup": "",
            "spikyRelativeTo": fld("Spiky relative to"),
            "nonObviousAngle": fld("The non-obvious angle"),
            "elaboration": fld("Elaboration", "Core Q"),
            "whyItWins": "", "statusQuo": "", "audienceFit": "",
            "prediction": fld("Prediction/Disconfirmer", "Prediction", "Disconfirmer"),
            "howToResolve": fld("How to resolve it"),
            "validation": "", "testing": {"test1": "", "test2": "", "test3": ""},
            "insightRefs": insight_refs,
        })
    return spovs


def parse_candidate_experts(folder: Path) -> list[dict]:
    """Best-effort experts from the 01 file's 'Candidate experts' section."""
    fp = find_facts_file(folder)
    if not fp:
        return []
    sections = split_h2(read(fp))
    body = find_section(sections, "candidate expert") or find_section(sections, "expert")
    if not body:
        return []
    experts: list[dict] = []
    for seg in re.split(r"[·;\n]", body):
        seg = seg.strip(" -*")
        if not seg:
            continue
        seg = re.sub(r"^\*\*[^*]+\*\*\s*:?\s*", "", seg)      # drop a leading **Category:** label
        seg = re.sub(r"^[A-Z][A-Za-z /&]+:\s*", "", seg)       # drop a plain "Category:" label
        url = first_url(seg)
        name = strip_md(re.sub(r"https?://\S+", "", seg.split("(")[0])).strip(" .,-")
        if not name or len(name) < 3 or len(name) > 80:
            continue
        if name.lower().startswith(("full ", "plus ", "see ", "and ")):
            continue
        experts.append({"name": name, "who": "", "focus": "", "whyFollow": "", "where": url})
    seen: dict[str, dict] = {}
    for e in experts:
        seen.setdefault(e["name"], e)
    return list(seen.values())[:40]


# ---------------------------------------------------------------------------
# per-run build
# ---------------------------------------------------------------------------

def finalize_run(run: dict) -> dict:
    """Compute cross-link edges, the graph, and stats for a run dict."""
    run["_insightSourceEdges"] = link_insights_to_sources(run["insights"], run["dok2"])
    run["graph"] = build_graph(run)
    tiers: dict[str, int] = {}
    for sp in run["spovs"]:
        tiers[sp["tier"]] = tiers.get(sp["tier"], 0) + 1
    src_count = sum(len(c["sources"]) for c in run["dok2"])
    fact_count = sum(len(s["facts"]) for c in run["dok2"] for s in c["sources"])
    run["stats"] = {
        "sources": src_count, "facts": fact_count,
        "insights": len(run["insights"]), "spovs": len(run["spovs"]),
        "experts": len(run["experts"]), "tiers": tiers,
    }
    return run


def parse_run(folder: Path) -> dict | None:
    bl = folder / "brainlift.md"
    if not bl.exists():
        return None
    md = read(bl)
    if not md.strip():
        return None
    sections = split_h2(md)

    title_m = re.search(r"^#\s+(.*)$", md, re.M)
    title = strip_md(title_m.group(1)) if title_m else folder.name

    headline = find_section(sections, "headline")
    if not headline:
        # blockquote subtitle right after the title
        bm = re.search(r"^>\s*(.+)$", md, re.M)
        headline = strip_md(bm.group(1)) if bm else ""
    headline = strip_md(headline)

    owners = find_section(sections, "owners")

    run = {
        "slug": folder_slug(folder),
        "folder": folder_slug(folder),
        "title": title,
        "headline": headline,
        "owners": strip_md(owners)[:600],
        "purpose": parse_purpose(sections),
        "dok2": parse_dok2(sections),
        "insights": parse_insights(sections),
        "spovs": parse_spovs(sections),
        "experts": parse_experts(sections),
        "pipeline": annotate_pipeline(folder),
        "partial": False,
    }
    run.update(parse_map_and_question(folder))
    # if purpose had an audience but no target user, use it
    if not run.get("targetUser") and run["purpose"].get("audience"):
        run["targetUser"] = run["purpose"]["audience"]

    return finalize_run(run)


# ---------------------------------------------------------------------------
# LIVE parsing: a run folder that may not have brainlift.md yet
# ---------------------------------------------------------------------------

_LIVE_HINT_FILES = ("brainlift.md", "01-experts-and-facts.md",
                    "02-summary-insights.md", "03-spov-candidates.md", "_progress.json")


def build_partial_run(folder: Path) -> dict:
    """Assemble a run from whatever intermediate artifacts exist so far."""
    mq = parse_map_and_question(folder)
    dok2, insights = parse_intermediate_synthesis(folder)
    run = {
        "slug": folder_slug(folder),
        "folder": folder_slug(folder),
        "title": mq.get("coreQuestion") or folder_slug(folder),
        "headline": "",
        "owners": "",
        "purpose": {"northStar": "", "inScope": [], "outOfScope": ""},
        "dok2": dok2,
        "insights": insights,
        "spovs": parse_spov_candidates(folder),
        "experts": parse_candidate_experts(folder),
        "pipeline": annotate_pipeline(folder),
        "partial": True,
    }
    run.update(mq)
    return finalize_run(run)


def attach_progress(folder: Path, run: dict) -> dict:
    """Fold _progress.json into the run and mark pipeline step statuses."""
    has_final = (folder / "brainlift.md").exists()
    hp = folder / "_health.json"
    if hp.exists():
        try:
            run["health"] = json.loads(read(hp))
        except Exception:
            pass
    prog = None
    fp = folder / "_progress.json"
    if fp.exists():
        try:
            prog = json.loads(read(fp))
        except Exception:
            prog = None

    if prog:
        run["progress"] = prog
        run["status"] = prog.get("status") or ("complete" if has_final else "running")
        run["updatedAt"] = prog.get("updatedAt") or iso_mtime(folder)
        run["currentStep"] = prog.get("currentStep", "")
        run["note"] = prog.get("note", "")
        if prog.get("topic") and not has_final:
            run["title"] = prog["topic"]
        si = int(prog.get("stepIndex", 0))
        st = run["status"]
        for i, step in enumerate(run["pipeline"]):
            if st == "complete":
                step["status"] = "done"
            elif i < si:
                step["status"] = "done"
            elif i == si:
                step["status"] = "error" if st == "error" else "running"
            else:
                step["status"] = "pending"
    else:
        run["status"] = "complete" if has_final else "partial"
        run["updatedAt"] = iso_mtime(folder)
        run["currentStep"] = ""
        run["note"] = ""
        for step in run["pipeline"]:
            step["status"] = "done" if step.get("present") else "pending"
    return run


def parse_run_folder(folder: Path) -> dict | None:
    """Parse a run whether or not it is finished. Prefers the rich brainlift.md;
    falls back to intermediate artifacts for an in-progress run."""
    bl = folder / "brainlift.md"
    run = None
    if bl.exists() and read(bl).strip():
        try:
            run = parse_run(folder)
        except Exception:
            run = None
    if run is None:
        if any((folder / n).exists() for n in _LIVE_HINT_FILES) or list(folder.glob("01*.md")):
            run = build_partial_run(folder)
    if run is None:
        return None
    attach_progress(folder, run)
    attach_relationships(folder, run)
    return run


# ---------------------------------------------------------------------------
# server helpers (imported by serve.py)
# ---------------------------------------------------------------------------

_STATUS_FILES = ["_progress.json", "_health.json", "brainlift.md", "04-spov-validation.md",
                 "03-spov-candidates.md", "02b-insights-validated.md",
                 "02-summary-insights.md", "01c-expert-signals.md",
                 "01b-citations.md", "01-experts-and-facts.md", "child-brainlifts.md"]


def list_run_folders() -> list[Path]:
    folders: set[Path] = set()
    for name in ("brainlift.md", "01-experts-and-facts.md", "_progress.json"):
        for p in BRAINLIFTS_DIR.rglob(name):
            folders.add(p.parent)
    return sorted(folders)


def run_signature(folder: Path) -> str:
    parts = []
    for n in _STATUS_FILES:
        p = folder / n
        try:
            parts.append(f"{n}:{int(p.stat().st_mtime)}")
        except OSError:
            pass
    return "|".join(parts)


def folder_status(folder: Path) -> dict:
    slug = folder_slug(folder)
    has_final = (folder / "brainlift.md").exists()
    out = {"slug": slug, "status": "complete" if has_final else "partial",
           "stepIndex": None, "updatedAt": "", "topic": "", "sig": run_signature(folder)}
    fp = folder / "_progress.json"
    if fp.exists():
        try:
            prog = json.loads(read(fp))
            out["status"] = prog.get("status", out["status"])
            out["stepIndex"] = prog.get("stepIndex")
            out["updatedAt"] = prog.get("updatedAt", "")
            out["topic"] = prog.get("topic", "")
        except Exception:
            pass
    hp = folder / "_health.json"
    if hp.exists():
        try:
            out["health"] = json.loads(read(hp)).get("overall")
        except Exception:
            pass
    if not out["updatedAt"]:
        out["updatedAt"] = iso_mtime(folder)
    return out


def live_manifest() -> list[dict]:
    out = []
    for folder in list_run_folders():
        try:
            run = parse_run_folder(folder)
        except Exception:
            continue
        if not run:
            continue
        out.append({
            "slug": run["slug"], "title": run["title"], "headline": run.get("headline", ""),
            "stats": run["stats"], "status": run.get("status", ""),
            "updatedAt": run.get("updatedAt", ""), "partial": run.get("partial", False),
            "parentSlug": (run.get("parent") or {}).get("slug"),
            "childSlugs": [c["slug"] for c in run.get("children", [])],
        })
    out.sort(key=lambda m: m.get("updatedAt", ""), reverse=True)
    out.sort(key=lambda m: 0 if m.get("status") == "running" else 1)
    return out


# ---------------------------------------------------------------------------
# child brainlift relationships (parent <-> child tracking)
# ---------------------------------------------------------------------------

def _run_title(folder: Path) -> str:
    fp = folder / "_progress.json"
    if fp.exists():
        try:
            t = json.loads(read(fp)).get("topic")
            if t:
                return t
        except Exception:
            pass
    bl = folder / "brainlift.md"
    if bl.exists():
        m = re.search(r"^#\s+(.*)$", read(bl), re.M)
        if m:
            return strip_md(m.group(1))
    return folder_slug(folder).split("/")[-1].replace("-", " ")


def _resolve_child_slug(folder: Path, target: str) -> str | None:
    """Resolve a markdown link target to a brainlifts/<slug>, without requiring the
    folder to exist yet. Returns None for external links or non-brainlifts paths."""
    target = (target or "").strip().split("#")[0].strip()
    if not target or target.startswith(("http://", "https://", "mailto:")):
        return None
    base = (ROOT / target) if target.startswith("brainlifts/") else (folder / target)
    try:
        cand = base.resolve()
    except Exception:
        return None
    if cand.suffix:                       # a file link (…/brainlift.md) -> its folder
        cand = cand.parent
    try:
        slug = str(cand.relative_to(BRAINLIFTS_DIR.resolve())).replace("\\", "/")
    except Exception:
        return None
    return slug if slug and slug not in (".", "") else None


def _cbfield(block: str, label: str) -> str:
    m = re.search(rf"\*?\*?{label}\*?\*?\s*[:—-]\s*(.+)", block, re.I)
    return strip_md(m.group(1)) if m else ""


def parse_children(folder: Path) -> list[dict]:
    """Children declared by this run: nested children/ folders + approved candidates
    in child-brainlifts.md + links in a brainlift.md 'Child BrainLift' section."""
    selfslug = folder_slug(folder)
    children: dict[str, dict] = {}

    def add(slug, **kw):
        if not slug or slug == selfslug:
            return
        c = children.setdefault(slug, {"slug": slug,
                                       "title": slug.split("/")[-1].replace("-", " ").strip(),
                                       "question": "", "gate": ""})
        for k, v in kw.items():
            if v:
                c[k] = v

    # (1) structural: <folder>/children/<child>/
    cdir = folder / "children"
    if cdir.is_dir():
        for sub in sorted(p for p in cdir.iterdir() if p.is_dir()):
            if (sub / "brainlift.md").exists() or list(sub.glob("01*.md")) or (sub / "_progress.json").exists():
                add(folder_slug(sub), gate="spawned")

    # (2) child-brainlifts.md candidate blocks with an approved/running/complete gate
    p = folder / "child-brainlifts.md"
    if p.exists():
        md = read(p)
        heads = list(re.finditer(r"^#{2,4}\s*Candidate\b.*$", md, re.M))
        for i, h in enumerate(heads):
            blk = md[h.end(): heads[i + 1].start() if i + 1 < len(heads) else len(md)]
            gate = _cbfield(blk, "Gate status") or _cbfield(blk, "Status")
            if gate and re.search(r"defer|reject", gate, re.I):
                continue
            slug = None
            for tgt in re.findall(r"\]\(([^)]+)\)", blk):
                s = _resolve_child_slug(folder, tgt)
                if s and s != selfslug:
                    slug = s
                    break
            if slug:
                title = strip_md(re.sub(r"^#{2,4}\s*Candidate\s*\d*\s*[—:\-]*\s*", "", h.group(0)))
                add(slug, title=title, question=_cbfield(blk, "Core question")[:280],
                    gate=(gate[:80] or "spawned"))

    # (3) brainlift.md "Child BrainLift(s)" section links
    bl = folder / "brainlift.md"
    if bl.exists():
        md = read(bl)
        m = re.search(r"^##+\s*Child BrainLift.*$([\s\S]*?)(?=^##\s|\Z)", md, re.M | re.I)
        if m:
            for lm in re.finditer(r"\[([^\]]+)\]\(([^)]+)\)", m.group(1)):
                s = _resolve_child_slug(folder, lm.group(2))
                if s and s != selfslug:
                    add(s, title=strip_md(lm.group(1))[:120], gate="completed")

    return list(children.values())


_REL: dict = {"sig": None, "parent_of": {}, "children_of": {}}


def relationships() -> dict:
    """Global parent<->child map across all runs, cached by child-brainlifts.md mtimes."""
    folders = list_run_folders()
    sig = tuple(sorted(
        (folder_slug(f),
         int((f / "child-brainlifts.md").stat().st_mtime) if (f / "child-brainlifts.md").exists() else 0)
        for f in folders))
    if _REL["sig"] == sig:
        return _REL
    parent_of: dict[str, str] = {}
    children_of: dict[str, list] = {}
    for f in folders:
        kids = parse_children(f)
        children_of[folder_slug(f)] = kids
        for k in kids:
            parent_of.setdefault(k["slug"], folder_slug(f))
    _REL.update(sig=sig, parent_of=parent_of, children_of=children_of)
    return _REL


def attach_relationships(folder: Path, run: dict) -> dict:
    rel = relationships()
    slug = run["slug"]
    kids = [dict(c) for c in rel["children_of"].get(slug, [])]
    for c in kids:
        cf = BRAINLIFTS_DIR / c["slug"]
        c["exists"] = cf.is_dir()
        if c["exists"]:
            c["status"] = folder_status(cf)["status"]
            c["title"] = _run_title(cf) or c.get("title")
        else:
            c["status"] = "planned"
    run["children"] = kids
    ps = rel["parent_of"].get(slug)
    run["parent"] = {"slug": ps, "title": _run_title(BRAINLIFTS_DIR / ps)} if ps else None
    return run


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    runs: list[dict] = []
    for bl in sorted(BRAINLIFTS_DIR.rglob("brainlift.md")):
        folder = bl.parent
        try:
            run = parse_run(folder)
            if run:
                attach_relationships(folder, run)
        except Exception as exc:  # keep the build resilient
            print(f"  ! failed {folder.name}: {exc}")
            continue
        if run and run["spovs"]:  # only ship runs that actually have DOK 4 content
            runs.append(run)

    # richness score to pick a good default + ordering
    def richness(r: dict) -> int:
        s = r["stats"]
        return s["sources"] * 2 + s["insights"] * 3 + s["spovs"] * 3 + s["experts"]

    runs.sort(key=richness, reverse=True)

    manifest = []
    for r in runs:
        # write individual file (server mode / debugging)
        (OUT_DIR / f"{r['slug'].replace('/', '__')}.json").write_text(
            json.dumps(r, ensure_ascii=False, indent=1), encoding="utf-8")
        manifest.append({
            "slug": r["slug"],
            "title": r["title"],
            "headline": r["headline"],
            "stats": r["stats"],
            "parentSlug": (r.get("parent") or {}).get("slug"),
            "childSlugs": [c["slug"] for c in r.get("children", [])],
        })

    (OUT_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")

    bundle = {"manifest": manifest, "runs": {r["slug"]: r for r in runs}}
    data_js = "window.__BRAINLIFTS__ = " + json.dumps(bundle, ensure_ascii=False) + ";\n"
    (OUT_DIR / "data.js").write_text(data_js, encoding="utf-8")

    print(f"Parsed {len(runs)} runs -> {OUT_DIR}")
    for r in runs[:12]:
        s = r["stats"]
        print(f"  - {r['slug']:<45} src={s['sources']:>2} ins={s['insights']:>2} "
              f"spov={s['spovs']:>2} exp={s['experts']:>2} tiers={s['tiers']}")


if __name__ == "__main__":
    main()
