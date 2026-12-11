"""What the newsletter prints about one entry: the relevant answers, each with a label a reader understands.

An entry keeps a handful of general fields (venue, date, badge ...) beside every answer its form collected. `describe` turns the two into

    {"kicker": "Journal Publications", "title": ..., "people": ["Authors", "A, B"] or None,
     "facts": [[label, value]], "notes": [[label, paragraph]], "links": [[label, url]]}

Which answers are relevant, and what they are called, depends on the section and the category. Values are tidied (dates written out,
rupee amounts grouped, roll numbers and employee IDs removed from names), "NA" answers are dropped, and nothing is printed twice. Fields
missing from an older import are recovered from the raw answers. The studio's previews and the Word document both use this.
"""
import json
import re
from typing import Any, Dict, List, Optional

from backend.master.common import norm_header, parse_date, parse_num

FORM_FOR_SECTION = {"sec_student": "form_student", "sec_research": "form_research", "sec_faculty": "form_faculty",
                    "sec_departmental": "form_departmental", "sec_industry": "form_industry"}
EMPTY = {"", "na", "n a", "nil", "none", "nothing", "not applicable", "no", "0"}
MONEY_KEYS = {"funding_amount", "prize_amount", "budget_amount"}
MAX_FACTS, MAX_NOTES = 10, 3

# answers that are for the department's records, not for a reader
HIDDEN_KEYS = {"category", "title", "is_landmark", "publish_permission", "authorization_confirmed", "entry_kind", "_submitter", "_participants",
               "_contributors", "emp_id", "x_faculty_email", "x_department_designation", "designation_at_time", "x_issn", "extra_notes", "x_remarks",
               "challenges", "sustainability", "related_initiatives", "related_refs", "credential_no", "x_industry_contact", "x_revenue",
               "x_proposal_date", "x_research_scholar_guide", "demo_url", "x_prize_received", "x_academic_year", "x_programme_section",
               "x_agency_category", "x_client_category", "x_journal_type", "x_faculty_coordinators", "x_phd_registration_date", "media_url"}

LABELS = {
    "x_publisher": "Publisher", "x_volume_issue": "Volume and issue", "quartile": "Journal quartile", "impact_factor": "Impact factor",
    "x_organizing_institution": "Organised by", "conference_level": "Conference type", "x_conference_mode": "Mode", "x_mode": "Mode",
    "x_publication_type": "Publication type", "x_project_duration": "Project duration", "x_research_domain": "Research area",
    "contribution_statement": "Role", "x_nature_of_consultancy": "Nature of consultancy", "current_status": "Status", "x_ip_type": "Type",
    "x_publication_date": "Published", "x_grant_date": "Granted", "x_technology_area": "Technology area", "x_country": "Country",
    "collaborators": "In collaboration with", "ip_status": "Licensing", "x_student_contributors": "Student contributors", "x_deployed": "Deployed",
    "x_scholar": "Research scholar", "x_supervisor": "Supervisor", "x_phd_supervisors": "Supervisors", "x_target_audience": "Audience",
    "x_participants": "Participants", "x_phd_role": "Faculty role", "x_phd_university": "University", "x_phd_type": "PhD type",
    "x_phd_viva_date": "Viva voce", "x_phd_support": "Fellowship", "x_phd_publications": "Publications from the thesis",
    "x_scholar_position": "Scholar's current position", "x_phd_supervisor_institution": "Supervisor's institution",
    "other_contributors": "Other contributors", "x_conducting_agency": "Organised by", "city_venue": "Venue", "x_duration": "Duration",
    "x_certification_level": "Certification level", "x_score": "Score", "recognition_type": "Role", "x_topic": "Topic", "x_event_name": "Event",
    "duration_hours": "Duration (hours)", "x_conducting_body": "Conducted by", "x_collaborating": "In collaboration with",
    "x_professional_body": "Professional body", "x_membership_grade": "Membership grade", "x_validity": "Validity",
    "role_contribution": "Role", "x_journal_name": "Journal", "x_subject_area": "Subject area", "x_appointment_date": "Appointed", "x_tenure": "Tenure",
    "x_members": "Department members", "venue": "Venue", "units_involved": "Organising departments", "x_coordinators": "Faculty coordinators",
    "participant_count": "Participants", "target_audience": "Audience", "x_resource_person": "Resource person",
    "x_resource_designation": "Resource person's position", "x_resource_persons": "Resource persons", "x_budget_and_source": "Budget and funding source",
    "x_committee": "Organising committee", "x_sponsorship": "Sponsorship", "agreement_expiry": "Valid until", "actual_count": "Students participated",
    "speakers": "Resource person", "x_speaker_designation": "Designation", "activity_format": "Nature of activity", "x_alumni_batch": "Alumni batch",
    "x_expertise": "Expertise", "mentor_emp_id": "Faculty mentor", "x_year_of_study": "Year of study", "x_nature_of_participation": "Participation",
    "x_venue": "Venue", "prize_amount": "Prize money", "start_date": "Start date", "end_date": "End date",
}
NOTE_LABELS = {"objectives": "Objectives", "objective": "Objective", "key_findings": "Outcomes", "outputs": "Key outputs", "success_indicators": "Impact",
               "outcome_impact": "Skills gained", "learning_outcomes": "Skills developed", "measurable_outcomes": "Outcomes", "problem": "Problem addressed",
               "summary_outcomes": "Outcomes", "x_equipment_procured": "Equipment and facilities", "infra_upgrade": "Upgrade details",
               "abstract": "Summary", "overview": "Overview", "description": "Highlights", "mou_scope": "Scope", "x_topic": "Topics covered"}
PHOTO_LINK_KEYS = {"x_viva_voce_photos", "x_photo_collection"}
LINK_LABELS = {"evidence_url": "Supporting document", "venue_url": "Read online", "x_thesis_url": "Thesis"}

# raw column words that fill a field an older import left empty
RECOVER = {
    "title": ("name of competition", "official title", "exact title", "title of"),
    "author_or_person": ("student name", "authors", "faculty full name", "team members", "investigators"),
    "organization_or_venue": ("organizing institute", "venue journal", "awarding body", "awarding authority", "partner company", "host institution"),
    "event_date": ("date of", "event date", "start date"),
    "grant_or_prize_amount": ("position rank", "grant amount"),
    "description": ("abstract", "description", "summary", "highlights", "achievement details"),
    "badge_tag": ("impact badge",),
    "photo_url": ("photo link", "photograph link"),
    "evidence_url": ("evidence", "proof", "certificate link"),
}


def _specs() -> Dict[str, Any]:
    try:
        from backend.master import ingest
        return ingest.specs()["forms"]
    except Exception:          # no form definitions: the entry's own fields are still printed
        return {}


# ------------------------------------------------------------------------------------------------ tidying values
def tidy(value: Any) -> str:
    """One line of clean text; '' when the answer says there is nothing."""
    text = re.sub(r"\s+", " ", str(value or "")).strip(" ;,|")
    return "" if norm_header(text) in EMPTY and not re.search(r"[1-9]", text) else text


def paragraphs(value: Any) -> List[str]:
    out = []
    for line in str(value or "").split("\n"):
        line = tidy(line)
        if line:
            out.append(line[0].upper() + line[1:])
    return out


def nice_date(value: str) -> str:
    """2025-09-12 -> 12 September 2025, 2025-09 -> September 2025; anything written in words is left as it is."""
    text = tidy(value)
    m = re.fullmatch(r"(\d{4})-(\d{1,2})(?:-01)?", text) if len(text) <= 7 else None
    months = "January February March April May June July August September October November December".split()
    if m and 1 <= int(m.group(2)) <= 12:
        return f"{months[int(m.group(2)) - 1]} {m.group(1)}"
    if re.fullmatch(r"\d{4}-\d{1,2}-\d{1,2}([ T][\d:.]+)?|\d{1,2}[/.-]\d{1,2}[/.-]\d{4}( [\d:]+)?", text):
        iso = parse_date(text)
        if iso:
            y, mon, day = (int(x) for x in iso[:10].split("-"))
            return f"{day} {months[mon - 1]} {y}"
    return text


def money(value: str) -> str:
    text = tidy(value)
    if re.fullmatch(r"(₹|rs\.?|inr)?\s*[\d,]+(\.\d+)?\s*(/-)?\s*(lakhs?|lacs?|crores?)?", text, re.I):
        n = parse_num(text)
        if not n:
            return ""
        from backend.master.profiles import inr
        return inr(n)
    return text


def _person(part: str) -> str:
    """'EMP001 - Dr. Priya', '22ITA01 - Asha UG-G1-4' or 'EXT - Dr. J. Smith - IIT Madras' -> the name (and affiliation)."""
    bits = [b.strip() for b in re.split(r"\s+[-–]\s+", part.strip()) if b.strip()]
    external = False
    if len(bits) > 1 and (re.fullmatch(r"(?i)ext(ernal)?", bits[0]) or (re.search(r"\d", bits[0]) and " " not in bits[0])):
        external = bits[0].lower().startswith("ext")
        bits = bits[1:]
    if not bits:
        return ""
    name = re.sub(r"\s*\((UG|PG)\b[^)]*\)\s*$|\s+(UG|PG)-G\d+-\d+\s*$", "", bits[0]).strip()
    return f"{name} ({bits[1]})" if external and len(bits) > 1 else name


def names(value: Any) -> str:
    """A list of people, once each, without IDs or e-mail addresses."""
    seen: Dict[str, str] = {}
    for part in re.split(r"\n|;|,(?![^(]*\))", str(value or "")):
        name = _person(part)
        if name and "@" not in name and norm_header(name) not in EMPTY:
            seen.setdefault(norm_header(name), name)
    return ", ".join(seen.values())


def _fact_value(key: str, kind: str, value: str) -> str:
    if key in MONEY_KEYS:
        return money(value)
    if kind == "date":
        return nice_date(value)
    lines = [l for l in str(value).split("\n") if l.strip()]
    if kind in ("faculty", "roster_any", "roster_roll") or any(re.match(r"\s*(EMP\d+|EXT|\d{2}[A-Z]+\d+)\s+[-–]\s", l) for l in lines):
        return "; ".join(filter(None, (tidy(_person(l)) for l in lines)))
    return "; ".join(filter(None, (tidy(l) for l in lines)))


def _question_label(title: str) -> str:
    """A form question as a short label (for fields the Admin adds later)."""
    text = re.sub(r"\([^)]*\)", "", title)
    text = re.sub(r"(?i)\b(if any|if applicable)\b|^(enter|upload|select|mention)( the| your)?\s+|^name of the\s+", "", text)
    text = re.sub(r"\s+", " ", text).strip(" .?:,-/")
    return text[:1].upper() + text[1:] if text else title


# ------------------------------------------------------------------------------------------------ labels that depend on the category
def _labels_for(section_id: str, category: str) -> Dict[str, str]:
    c = category.lower()
    has = lambda *words: any(w in c for w in words)
    out = {"people": "By", "venue": "Organisation", "date": "Date", "amount": "Award"}
    if section_id == "sec_research":
        out.update(people="Faculty", venue="Published in / funded by", amount="Reference")
        if has("journal"):
            out.update(people="Authors", venue="Journal", date="Published")
        elif has("conference"):
            out.update(people="Authors", venue="Conference", date="Published")
        elif has("book"):
            out.update(people="Authors", venue="Publisher", date="Published")
        elif has("funded"):
            out.update(people="Investigators", venue="Funding agency", date="Sanctioned", amount="Grant")
        elif has("consultancy"):
            out.update(people="Consultants", venue="Client", date="Started", amount="Consultancy value")
        elif has("patent", "intellectual"):
            out.update(people="Inventors", venue="Organisation", date="Filed", amount="Application number")
    elif section_id == "sec_faculty":
        out.update(people="Faculty", venue="Organised by", amount="Award")
        if has("award", "honor"):
            out.update(venue="Awarded by", date="Awarded on")
        elif has("certification"):
            out.update(venue="Certified by", date="Completed on")
        elif has("keynote", "lecture", "resource person", "session"):
            out.update(venue="Host institution")
        elif has("membership", "editorial"):
            out.update(venue="Professional body / publisher", date="Since")
    elif section_id == "sec_student":
        out.update(people="Students", venue="Organised by", date="Date", amount="Result")
    elif section_id == "sec_departmental":
        out.update(people="Faculty in charge", venue="Organisation", amount="Details")
        if has("mou", "collaboration"):
            out.update(venue="Partner organisation", date="MoU effective from")
        elif has("achievement", "award"):
            out.update(venue="Conferred by")
    elif section_id == "sec_industry":
        out.update(people="Faculty coordinators", venue="Partner organisation", amount="Details")
        if has("visit"):
            out.update(venue="Organisation visited", date="Visit date")
        elif has("mou"):
            out.update(date="MoU effective from")
        elif has("lecture", "talk", "alumni"):
            out.update(venue="Speaker's organisation")
    return out


# ------------------------------------------------------------------------------------------------ the description of one entry
def answers_of(entry: Dict[str, Any], raw: Optional[Dict[str, Any]] = None) -> Dict[str, str]:
    """Every answer the entry carries: the raw response, overlaid with what the entry keeps of it."""
    out = dict(raw or {})
    try:
        out.update(json.loads(entry.get("extra_data_json") or "{}"))
    except (ValueError, TypeError):
        pass
    return {k: str(v) for k, v in out.items() if not str(k).startswith("_") and v is not None and str(v).strip()}


def recover(entry: Dict[str, Any], answers: Dict[str, str]) -> Dict[str, Any]:
    """Fill the general fields an older import left empty from the raw answers."""
    out = dict(entry)
    heads = [(norm_header(k), v) for k, v in answers.items()]
    for field, words in RECOVER.items():
        current = str(out.get(field) or "").strip()
        unusable = not current or (field == "title" and current == "Untitled Submission") or (field == "author_or_person" and "@" in current)
        if unusable:
            found = next((v for w in words for h, v in heads if w in h and v.strip()), "")
            if found:
                out[field] = found.strip()
            elif current and field == "author_or_person":
                out[field] = ""                                   # an e-mail address is not a name
    return out


def describe(entry: Dict[str, Any], raw: Optional[Dict[str, Any]] = None, category_name: str = "") -> Dict[str, Any]:
    answers = answers_of(entry, raw)
    entry = recover(entry, answers)
    section = str(entry.get("section_id") or "")
    spec = _specs().get(FORM_FOR_SECTION.get(section, ""))
    by_norm = {norm_header(k): v for k, v in answers.items()}

    category, questions = "", []
    if spec and by_norm:
        from backend.master import blocks
        category = blocks.category_of(spec, by_norm) or ""
        questions = sorted(blocks.questions_for(spec, category or None, legacy=True), key=lambda q: bool(q.get("legacy")))
    if not category:                                              # older imports: their own "... Category" column, else the sub-section
        category = next((v for h, v in by_norm.items() if h.endswith("category") and "agency" not in h and "client" not in h), "") or category_name
    category = "" if norm_header(category) in ("general", "") else tidy(category)
    labels = _labels_for(section, category)

    facts: List[Dict[str, Any]] = []          # {label, value, tag, rank}
    notes: List[List[str]] = []
    links: List[List[str]] = []
    covered, used = set(), set()

    def fact(label: str, value: str, tag: str = "", rank: int = 5):
        if value and not any(f["label"] == label for f in facts):
            facts.append({"label": label, "value": value, "tag": tag, "rank": rank})
            covered.add(tag)

    def link(label: str, url: str):
        url = str(url or "").strip()
        if url.startswith(("http://", "https://", "media://")) and not any(u == url for _, u in links):
            links.append([label, url])

    for q in questions:
        titles = [n for n in (norm_header(t) for t in (q.get("q", ""), *q.get("aliases", []))) if n in by_norm and n not in used]
        if not titles:
            continue
        used.add(titles[0])
        value, key, kind, tag = by_norm[titles[0]], q.get("key") or "", q.get("type") or "text", q.get("nl") or ""
        if kind in ("url", "file", "photo"):
            if key not in PHOTO_LINK_KEYS and key in LINK_LABELS:
                for url in value.split(", "):
                    link(LINK_LABELS[key], url)
            continue
        if key in HIDDEN_KEYS or q.get("submitter") or q.get("auto") or q.get("derived") or kind in ("section", "confirm"):
            continue
        if tag == "description":
            continue
        if kind == "para" and key in NOTE_LABELS:
            notes.extend([NOTE_LABELS[key], p] for p in paragraphs(value))
        elif tag == "organization_or_venue":
            fact(labels["venue"], _fact_value(key, kind, value), tag, 0)
        elif tag == "event_date":
            fact(labels["date"], nice_date(value), tag, 1)
        elif tag == "impact_or_indexing":
            fact("Level" if key == "level" or "level" in q.get("q", "").lower() else "Indexing", tidy(value), tag, 2)
        elif tag == "grant_or_prize_amount":
            title = q.get("q", "").lower()
            if key in MONEY_KEYS:
                fact(labels["amount"] if labels["amount"] != "Award" else "Amount", money(value), tag, 3)
            else:
                label = "DOI" if "doi" in title else "ISBN" if "isbn" in title else "Result" if key == "position" else \
                    "Application number" if "application" in title else _question_label(q.get("q", ""))
                if label == "DOI" and value.strip().startswith("http"):
                    link("DOI", value)
                    covered.add(tag)
                else:
                    fact(label, tidy(value), tag, 3)
        else:
            text = _fact_value(key, kind, value)
            if len(text) > 160:
                notes.append([LABELS.get(key) or _question_label(q.get("q", "")), text])
            else:
                fact(LABELS.get(key) or _question_label(q.get("q", "")), text, key, 6)

    # what the general fields hold and no answer above has said
    if "organization_or_venue" not in covered:
        fact(labels["venue"], tidy(entry.get("organization_or_venue")), "organization_or_venue", 0)
    if "event_date" not in covered:
        fact(labels["date"], nice_date(entry.get("event_date") or ""), "event_date", 1)
    impact = tidy(entry.get("impact_or_indexing"))
    if "impact_or_indexing" not in covered and impact:
        label = "Level" if re.search(r"(?i)\b(level|international|national|state|district|zonal)\b", impact) else \
            "Indexing" if re.search(r"(?i)scopus|web of science|ieee|impact factor|ugc|\bq[1-4]\b|sci", impact) else \
            "Audience" if re.search(r"(?i)student|faculty|participant", impact) else "Level"
        fact(label, impact, "impact_or_indexing", 2)
    prize = re.sub(r"(?i)^(grant amount|grant|prize money|prize|amount|award)\s*:\s*", "", tidy(entry.get("grant_or_prize_amount")))
    if "grant_or_prize_amount" not in covered and prize:
        if prize.startswith("http"):
            if "doi.org" in prize:
                link("DOI", prize)
            else:
                link("Read online", prize)
        elif re.match(r"(?i)^(doi\b|10\.\d{4})", prize):
            fact("DOI", re.sub(r"(?i)^doi:?\s*", "", prize), "grant_or_prize_amount", 3)
        elif section == "sec_departmental":
            fact("Equipment / amount", money(prize), "grant_or_prize_amount", 3)
        else:
            fact(labels["amount"], money(prize), "grant_or_prize_amount", 3)
    link("Supporting document", entry.get("evidence_url"))

    start, end = (next((f for f in facts if f["label"] == l), None) for l in ("Start date", "End date"))
    if start and end:
        start.update(label="Held", value=f"{start['value']} to {end['value']}" if start["value"] != end["value"] else start["value"])
        facts.remove(end)
    elif start and any(f["tag"] == "event_date" and f["value"] == start["value"] for f in facts):
        facts.remove(start)
    if end and end in facts and any(f["tag"] == "event_date" and f["value"] == end["value"] for f in facts):
        facts.remove(end)

    badge = tidy(entry.get("badge_tag"))
    said = set(norm_header(" ".join(f["value"] for f in facts)).split())
    if badge and not badge.startswith("http") and not set(norm_header(badge).split()) <= said:      # every word already printed
        fact("Highlight", badge, "badge_tag", 4)

    facts.sort(key=lambda f: f["rank"])          # stable: the rest stay in the order the form asks them

    people = names(entry.get("author_or_person"))
    label = labels["people"]
    if label == "Students" and "," not in people:
        label = "Student"

    body = [["", p] for p in paragraphs(entry.get("description"))]
    seen = {norm_header(p) for _, p in body}
    extra = []
    for note_label, text in notes:
        if norm_header(text) not in seen:
            seen.add(norm_header(text))
            extra.append([note_label, text])

    title = tidy(entry.get("title"))
    if not title or title == "Untitled Submission":
        title = category or "Untitled"
    return {"kicker": category, "title": title, "people": [label, people] if people else None,
            "facts": [[f["label"], f["value"]] for f in facts[:MAX_FACTS]], "notes": body + extra[:MAX_NOTES], "links": links,
            "fields": entry}
