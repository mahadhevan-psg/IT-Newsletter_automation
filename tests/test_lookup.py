"""Fill from DOI: parsing what was typed, mapping a Crossref record onto the form, matching authors, and the API (the network is faked)."""
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from backend.master import entry, lookup  # noqa: E402
from tests.test_entry import JOURNAL, RESEARCH, client, token, world  # noqa: E402,F401

pytestmark = pytest.mark.usefixtures("previous_forms")

RECORD = {"DOI": "10.1016/J.ESWA.2020.113338", "title": ["Deep <i>nets</i> for IT"], "container-title": ["Expert Systems"], "publisher": "Elsevier",
          "issn-type": [{"type": "electronic", "value": "1873-6793"}, {"type": "print", "value": "0957-4174"}], "volume": "150", "issue": "2",
          "type": "journal-article", "issued": {"date-parts": [[2020, 7]]},
          "author": [{"given": "Asha", "family": "Rao", "affiliation": []}, {"given": "John", "family": "Smith", "affiliation": [{"name": "MIT"}]}]}


@pytest.fixture(autouse=True)
def fake_network(monkeypatch):
    lookup._cache.clear(); lookup._hits.clear()
    def fake(url):
        if "/works/10.1016" in url:
            return {"message": RECORD}
        if "/works/10.0000" in url:
            raise lookup.NotFound()
        if "openalex" in url:
            return {"authorships": []}
        return {"message": {"items": [RECORD]}}
    monkeypatch.setattr(lookup, "_http_json", fake)


def test_what_is_typed_is_understood():
    assert lookup.parse_query(" https://doi.org/10.1016/J.ESWA.2020.113338. ") == ("doi", "10.1016/j.eswa.2020.113338")
    assert lookup.parse_query("doi:10.1109/5.771073")[0] == "doi"
    assert lookup.parse_query("978-3-16-148410-0") == ("isbn", "9783161484100")
    assert lookup.parse_query("A study of deep learning in IT")[0] == "title"
    for bad in ("", "short", "https://www.scopus.com/record/display.uri?eid=2-s2.0-1"):
        with pytest.raises(HTTPException) as e:
            lookup.parse_query(bad)
        assert e.value.status_code == 400


def test_a_record_fills_the_journal_form_and_matches_our_faculty(world):
    from database.master_db import db
    fields = entry.form_for(RESEARCH, JOURNAL)["fields"]
    with db() as c:
        r = lookup.lookup(c, "EMP001", "10.1016/j.eswa.2020.113338", fields)
    fill = r["fill"]
    assert fill["title"] == "Deep nets for IT" and fill["venue_publisher"] == "Expert Systems" and fill["x_publisher"] == "Elsevier"
    assert fill["identifier"] == "10.1016/j.eswa.2020.113338"
    assert fill["output_date"] == "2020-07-01" and fill["x_volume_issue_pages"] == "Volume 150, Issue 2"
    assert "quartile" not in fill and "indexing" not in fill and "impact_factor" not in fill and "evidence_url" not in fill
    assert fill["_contributors"].split("\n") == ["EMP001 - Dr. Asha Rao", "EXT - John Smith - MIT"]


def test_names_match_only_when_one_person_fits():
    assert lookup.same_person(lookup.tokens("A. Rao"), lookup.tokens("Dr. Asha Rao"))
    assert not lookup.same_person(lookup.tokens("B. Rao"), lookup.tokens("Dr. Asha Rao"))
    assert not lookup.same_person(lookup.tokens("Asha"), lookup.tokens("Ashok Rao"))


def test_the_api_needs_login_reports_missing_dois_and_limits_use(world):
    url = f"/api/entry/lookup?form_id={RESEARCH}&category={JOURNAL}&q="
    assert client.get(url + "10.1016/x").status_code in (401, 403)
    h = token("EMP001")
    ok = client.get(url + "10.1016/j.eswa.2020.113338", headers=h)
    assert ok.status_code == 200 and ok.json()["kind"] == "record"
    assert client.get(url + "10.0000/none", headers=h).status_code == 404
    t = client.get(url + "Deep learning for IT systems", headers=h).json()
    assert t["kind"] == "candidates" and t["candidates"][0]["doi"] == "10.1016/j.eswa.2020.113338"
    lookup._hits["EMP001"] = [__import__("time").time()] * lookup.LIMIT_PER_HOUR
    assert client.get(url + "10.1016/j.eswa.2020.113338", headers=h).status_code == 429


def test_an_unreachable_service_gives_a_friendly_error(world, monkeypatch):
    def down(url):
        raise lookup.LookupFailed("offline")
    monkeypatch.setattr(lookup, "_http_json", down)
    r = client.get(f"/api/entry/lookup?form_id={RESEARCH}&category={JOURNAL}&q=10.5555/abc", headers=token("EMP001"))
    assert r.status_code == 502 and "by hand" in r.json()["detail"]

