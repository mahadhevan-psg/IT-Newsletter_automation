"""
Fill in a publication from its DOI (or title / ISBN) so that faculty only check and correct what the entry form asks.

Sources: Crossref (the DOI registry: title, journal, publisher, ISSN/ISBN, volume, date, authors) and, only to learn an author's
organisation when Crossref does not say, OpenAlex. Both are free and need no key. Nothing is scraped: Google Scholar forbids automated
access, and Scopus, quartiles and impact factors are not in these records, so those fields stay for the person to fill in.

What comes back is a suggestion. The page fills only empty fields and marks them "filled automatically"; the author checks them,
the approver sees in the entry's history that it was pre-filled.
"""
import html
import json
import os
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException

CROSSREF = "https://api.crossref.org"
OPENALEX = "https://api.openalex.org"
TIMEOUT = 15
CACHE_SECONDS = 6 * 3600
LIMIT_PER_HOUR = 40

DOI_RE = re.compile(r"10\.\d{4,9}/[^\s\"<>]+", re.I)
URL_RE = re.compile(r"^(https?://|www\.)", re.I)


class LookupFailed(Exception):
    """The lookup service could not be reached (or answered with an error)."""


class NotFound(Exception):
    """The service answered: there is no such record."""


# ---------------------------------------------------------------- what the person typed
def parse_query(text: str) -> Tuple[str, str]:
    """('doi', '10.1016/..') | ('isbn', '9780...') | ('title', 'words'). Raises 400 with advice when it is a link without a DOI."""
    t = (text or "").strip()
    if not t:
        raise HTTPException(400, "Paste the DOI (it starts with 10.) or type the paper's title")
    m = DOI_RE.search(t)
    if m:
        return "doi", m.group(0).rstrip(".,;:)]}'\"").lower()
    digits = re.sub(r"[\s-]", "", t)
    if re.fullmatch(r"(97[89])?\d{9}[\dXx]", digits) and len(digits) in (10, 13):
        return "isbn", digits.upper()
    if URL_RE.match(t):
        raise HTTPException(400, "That link has no DOI in it (Scopus and Google Scholar links do not). Open the article, copy its DOI (it starts with 10.) and paste it here, or type the paper's title")
    if len(t) < 12:
        raise HTTPException(400, "Type more of the title, or paste the DOI (it starts with 10.)")
    return "title", t


# ---------------------------------------------------------------- talking to the services
_cache: Dict[str, Tuple[float, Any]] = {}
_hits: Dict[str, List[float]] = {}
_lock = threading.Lock()


def _agent() -> str:
    contact = (os.environ.get("LOOKUP_CONTACT") or "").strip()           # optional: Crossref gives a faster lane to callers who say who they are
    return "IT-Matrix/1.0 (department portal)" + (f"; mailto:{contact}" if contact else "")


def _http_json(url: str) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": _agent(), "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return json.loads(r.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise NotFound() from e
        raise LookupFailed(f"HTTP {e.code}") from e
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise LookupFailed(str(e)) from e


def _cached(key: str, fetch):
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < CACHE_SECONDS:
            return hit[1]
    value = fetch()
    with _lock:
        if len(_cache) > 500:
            _cache.clear()
        _cache[key] = (now, value)
    return value


def check_rate(user_id: str):
    """A person can look up a few dozen papers an hour; it keeps the free services from being hammered."""
    now = time.time()
    with _lock:
        recent = [t for t in _hits.get(user_id, []) if now - t < 3600]
        if len(recent) >= LIMIT_PER_HOUR:
            raise HTTPException(429, "That is a lot of look-ups in an hour. Please try again a little later, or fill the form in by hand")
        recent.append(now)
        _hits[user_id] = recent


# ---------------------------------------------------------------- Crossref record -> a plain record
def _clean(text: Any) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", str(text or "")))).strip()


def _first(v) -> str:
    return _clean(v[0]) if isinstance(v, list) and v else _clean(v) if isinstance(v, str) else ""


def _issn(m: Dict[str, Any]) -> str:
    typed = {x.get("type"): x.get("value") for x in m.get("issn-type", []) if x.get("value")}
    ordered = [typed[k] for k in ("print", "electronic") if k in typed] or list(m.get("ISSN") or [])
    return " / ".join(dict.fromkeys(ordered))                           # print first, then online, no repeats


def _isbn(m: Dict[str, Any]) -> str:
    typed = {x.get("type"): x.get("value") for x in m.get("isbn-type", []) if x.get("value")}
    return typed.get("print") or typed.get("electronic") or (m.get("ISBN") or [""])[0]


def _issued(m: Dict[str, Any]) -> Optional[List[int]]:
    for key in ("issued", "published", "published-print", "published-online"):
        parts = ((m.get(key) or {}).get("date-parts") or [[None]])[0]
        if parts and parts[0]:
            return [int(p) for p in parts if p]
    return None


def normalize(m: Dict[str, Any]) -> Dict[str, Any]:
    people = m.get("author") or m.get("editor") or []
    authors = []
    for a in people:
        given, family = _clean(a.get("given")), _clean(a.get("family"))
        name = _clean(f"{given} {family}") or _clean(a.get("name"))
        if name:
            authors.append({"name": name, "affiliation": _clean(((a.get("affiliation") or [{}])[0] or {}).get("name"))})
    typ = m.get("type") or ""
    event = _clean((m.get("event") or {}).get("name"))
    doi = (m.get("DOI") or "").lower()
    return {"doi": doi, "url": f"https://doi.org/{doi}" if doi else "", "type": typ, "title": _first(m.get("title")),
            "container": event if typ == "proceedings-article" and event else _first(m.get("container-title")) or event,
            "publisher": _clean(m.get("publisher")), "issn": _issn(m), "isbn": _isbn(m), "volume": _clean(m.get("volume")), "issue": _clean(m.get("issue")),
            "pages": _clean(m.get("page")), "date": _issued(m), "authors": authors}


def by_doi(doi: str) -> Dict[str, Any]:
    def fetch():
        return normalize(_http_json(f"{CROSSREF}/works/{urllib.parse.quote(doi, safe='/')}")["message"])
    return _cached("doi:" + doi, fetch)


def search(kind: str, text: str, rows: int = 5) -> List[Dict[str, Any]]:
    """Candidates for a title (or an ISBN), each with enough to recognise the paper; the DOI then gives the full record."""
    q = f"query.bibliographic={urllib.parse.quote(text)}" if kind == "title" else f"filter=isbn:{urllib.parse.quote(text)}"
    sel = "DOI,title,container-title,issued,author,type,publisher,event"

    def fetch():
        items = _http_json(f"{CROSSREF}/works?{q}&rows={rows}&select={sel}")["message"].get("items", [])
        return [normalize(i) for i in items if i.get("DOI")]
    return _cached(f"{kind}:{text.lower()}", fetch)


def _enrich_affiliations(rec: Dict[str, Any]):
    """Crossref often omits where an author works; OpenAlex usually knows. Only used for authors with nothing yet; never blocks."""
    if not rec["doi"] or all(a["affiliation"] for a in rec["authors"]):
        return
    try:
        data = _cached("oa:" + rec["doi"], lambda: _http_json(f"{OPENALEX}/works/doi:{urllib.parse.quote(rec['doi'], safe='/')}?select=authorships"))
    except (LookupFailed, NotFound):
        return
    known = [(tokens(x["author"].get("display_name", "")), "; ".join(i.get("display_name", "") for i in x.get("institutions", [])[:1]) or
              ((x.get("raw_affiliation_strings") or [""])[0])) for x in data.get("authorships", []) if x.get("author")]
    for a in rec["authors"]:
        if a["affiliation"]:
            continue
        mine = tokens(a["name"])
        hit = [aff for toks, aff in known if aff and same_person(mine, toks)]
        if len(hit) == 1:
            a["affiliation"] = _clean(hit[0])[:120]


# ---------------------------------------------------------------- who are the authors?
TITLES = {"dr", "prof", "professor", "mr", "mrs", "ms", "miss", "er", "shri", "smt", "sri"}


def tokens(name: str) -> List[str]:
    s = "".join(c for c in unicodedata.normalize("NFKD", name or "") if not unicodedata.combining(c)).lower()
    return [t for t in re.sub(r"[.,_()\-]+", " ", s).split() if t and t not in TITLES]


def same_person(a: List[str], b: List[str]) -> bool:
    """'P. Raman' = 'Dr. Priya Raman'; 'Raman' alone matches too (the caller refuses it if two people fit)."""
    la, lb = {t for t in a if len(t) > 1}, {t for t in b if len(t) > 1}
    if not la or not lb:
        return False
    short, long_ = (la, lb) if len(la) <= len(lb) else (lb, la)
    if not short <= long_ or not any(len(t) >= 3 for t in short):
        return False
    firsts_a, firsts_b = {t[0] for t in a}, {t[0] for t in b}
    return all(t in firsts_b for t in a if len(t) == 1) and all(t in firsts_a for t in b if len(t) == 1)


def match_people(conn, authors: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """For each author: the department's faculty member or student they are, if exactly one fits; otherwise an outsider."""
    faculty = [(r[0], r[1], tokens(r[1])) for r in conn.execute("SELECT emp_id, full_name FROM faculty WHERE status = 'Active' AND emp_id != 'ADMIN'")]
    students = [(r[0], r[1], tokens(r[1])) for r in conn.execute("SELECT roll_no, full_name FROM students WHERE status = 'Active'")]
    out = []
    for a in authors:
        mine, found, ambiguous = tokens(a["name"]), None, False
        for pool in (faculty, students):
            hits = [(i, n) for i, n, t in pool if same_person(mine, t)]
            if len(hits) == 1:
                found = hits[0]
                break
            ambiguous = ambiguous or len(hits) > 1
        out.append({**a, "as": f"{found[0]} - {found[1]}" if found else None, "ambiguous": bool(ambiguous and not found)})
    return out


def _line_text(s: str) -> str:
    return re.sub(r"\s*[;\n]+\s*", ", ", s or "").strip()                    # a roster is one person per line and ";" also splits lines


def roster(people: List[Dict[str, Any]]) -> str:
    lines = []
    for p in people:
        if p["as"]:
            lines.append(p["as"])
        else:
            lines.append(f"EXT - {_line_text(p['name'])}" + (f" - {_line_text(p['affiliation'])}" if p["affiliation"] else ""))
    return "\n".join(lines)


# ---------------------------------------------------------------- onto the form
def _date_value(date: Optional[List[int]]) -> Optional[str]:
    if not date:
        return None
    y, m, d = (date + [1, 1])[:3] if len(date) < 3 else date[:3]
    return f"{y:04d}-{(m or 1):02d}-{(d or 1):02d}"


def _volume_issue(rec: Dict[str, Any], pages: bool = False) -> Optional[str]:
    parts = [f"Volume {rec['volume']}" if rec["volume"] else "", f"Issue {rec['issue']}" if rec["issue"] else "", f"Pages {rec['pages']}" if pages and rec["pages"] else ""]
    return ", ".join(p for p in parts if p) or None


PUBLICATION_TYPES = {"book-chapter": "Book Chapter", "book": "Authored Book", "monograph": "Authored Book", "edited-book": "Edited Volume"}


def fill_for_form(rec: Dict[str, Any], people: List[Dict[str, Any]], fields: List[Dict[str, Any]]) -> Dict[str, str]:
    """{field id: value} for the fields of this form that the record can answer. Fields are recognised by what they ask (their label),
    because their ids differ from category to category and the Admin may add or retire fields."""
    out: Dict[str, str] = {}
    for f in fields:
        base, q, kind = f["fid"].split(".")[0], f["q"].lower(), f["type"]
        value: Optional[str] = None
        if base == "title":
            value = rec["title"]
        elif base == "venue_publisher":
            value = rec["container"]
        elif base == "output_date" and kind == "date":
            value = _date_value(rec["date"])
        elif kind == "roster_any" and base == "_contributors":
            value = roster(people) if people else None
        elif kind == "choice" and "type of publication" in q:
            value = PUBLICATION_TYPES.get(rec["type"])
        elif re.search(r"\bdoi\b", q):                                   # "DOI / ISSN" is a DOI field
            value = rec["doi"]
        elif "issn" in q:
            value = rec["issn"]
        elif "isbn" in q:
            value = rec["isbn"]
        elif re.search(r"\bpublisher\b", q):
            value = rec["publisher"]
        elif "volume" in q:
            value = _volume_issue(rec, "page" in q)
        elif base == "venue_url" or ("url" in q and ("article" in q or "published" in q)):
            value = rec["url"]
        if value and (kind != "choice" or value in (f.get("choices") or [])):
            out[f["fid"]] = value
    return out


def summary(rec: Dict[str, Any]) -> Dict[str, Any]:
    return {"doi": rec["doi"], "title": rec["title"], "container": rec["container"], "type": rec["type"], "year": (rec["date"] or [None])[0],
            "authors": [a["name"] for a in rec["authors"]]}


def lookup(conn, user_id: str, text: str, fields: List[Dict[str, Any]]) -> Dict[str, Any]:
    """The whole thing: what was typed -> either one record to fill the form with, or a short list to choose from."""
    kind, q = parse_query(text)
    check_rate(user_id)
    try:
        if kind == "doi":
            rec = by_doi(q)
            _enrich_affiliations(rec)
            people = match_people(conn, rec["authors"])
            fill = fill_for_form(rec, people, fields)
            return {"kind": "record", "summary": summary(rec), "fill": fill, "labels": {f["fid"]: f["q"] for f in fields if f["fid"] in fill},
                    "people": [{"name": p["name"], "as": p["as"], "affiliation": p["affiliation"], "ambiguous": p["ambiguous"]} for p in people]}
        found = search(kind, q)
        return {"kind": "candidates", "candidates": [summary(r) for r in found]}
    except NotFound:
        raise HTTPException(404, "No record was found for that DOI. Check it, or fill the form in by hand")
    except LookupFailed:
        raise HTTPException(502, "The look-up service could not be reached right now. You can fill the form in by hand")
