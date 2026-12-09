"""Fill from DOI on the forms the application ships now: books (ISBN), editorial boards (ISSN) and student publications (DOI). Network faked."""
import os
import sys

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from backend.master import entry, lookup  # noqa: E402
from tests.test_entry import world  # noqa: E402,F401
from tests.test_lookup import RECORD  # noqa: E402


# ------------------------------------------------------------------------------------------------ books, journals, students
BOOK_FORM = ("form_research", "Book / Book Chapters")
BOARD_FORM = ("form_faculty", "Membership in Professional Body & Editorial Board Roles")
STUDENT_FORM = ("form_student", "Research Publications / Patents")


def test_issn_and_isbn_are_recognised():
    assert lookup.parse_query("issn 0957-4174") == ("issn", "0957-4174")
    assert lookup.parse_query("1873679x") == ("issn", "1873-679X")
    assert lookup.parse_query("9780262033848") == ("isbn", "9780262033848")


def test_book_dates_from_open_library_are_read():
    assert lookup._book_date("2009") == [2009]
    assert lookup._book_date("March 2019") == [2019, 3]
    assert lookup._book_date("June 5, 2012") == [2012, 6, 5]
    assert lookup._book_date("n.d.") is None


def test_each_new_form_is_offered_the_lookup_and_filled_sensibly(world, monkeypatch):
    for form in (BOOK_FORM, BOARD_FORM, STUDENT_FORM):
        assert entry.form_for(*form)["lookup"] is True
    assert entry.form_for("form_student", "Sports Achievements")["lookup"] is False
    book = {"ISBN:9780262033848": {"title": "Introduction to Algorithms", "publishers": [{"name": "MIT Press"}], "publish_date": "July 31, 2009", "authors": [{"name": "Thomas H. Cormen"}]}}
    journal = {"message": {"title": "Expert Systems", "publisher": "Elsevier", "ISSN": ["1873-6793", "0957-4174"], "subjects": []}}
    def fake(url):
        if "openlibrary" in url:
            return book
        if "/journals/" in url:
            return journal
        return {"message": RECORD}
    monkeypatch.setattr(lookup, "_http_json", fake)
    from database.master_db import db
    with db() as c:
        b = lookup.lookup(c, "EMP001", "9780262033848", entry.form_for(*BOOK_FORM)["fields"])["fill"]
        j = lookup.lookup(c, "EMP001", "0957-4174", entry.form_for(*BOARD_FORM)["fields"])["fill"]
        s = lookup.lookup(c, "EMP001", "10.1016/j.eswa.2020.113338", entry.form_for(*STUDENT_FORM)["fields"])["fill"]
    assert b["title.2"] == "Introduction to Algorithms" and b["identifier.3"] == "9780262033848" and b["output_date.2"] == "2009-07-31" and "venue_url.3" not in b
    assert b["_contributors.2"] == "EXT - Thomas H. Cormen"
    assert j == {"x_journal_name": "Expert Systems", "host_org.4": "Elsevier", "x_issn": "0957-4174"}
    assert s["title"] == "Deep nets for IT" and s["organizer"] == "Expert Systems" and s["result_date"] == "2020-07-01"


def test_isbn_prefers_the_publishers_record_and_drops_advertisements(monkeypatch):
    lookup._cache.clear()
    spam = {"ISBN:9780132350884": {"title": 'Discount Code "BONUS99" - Get 60% Off', "publishers": [{"name": "x"}], "publish_date": "2026"}}
    monkeypatch.setattr(lookup, "_http_json", lambda url: spam if "openlibrary" in url else {"message": {"items": []}})
    assert lookup.book_record("9780132350884") is None
    book = {**RECORD, "type": "book", "ISBN": ["9780262033848"], "isbn-type": [{"type": "print", "value": "9780262033848"}]}
    monkeypatch.setattr(lookup, "_http_json", lambda url: {"message": {"items": [book]}})
    lookup._cache.clear()
    assert lookup.book_record("9780262033848")["doi"] == "10.1016/j.eswa.2020.113338"
