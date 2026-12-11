"""What the newsletter prints about an entry: the relevant answers, labelled and tidied."""
import json
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from backend.services import entry_details  # noqa: E402


def entry(section, **fields):
    return {"section_id": section, "title": "T", **fields}


def test_values_are_labelled_by_category_and_tidied():
    view = entry_details.describe(entry("sec_research", author_or_person="Dr. A, Dr. A, 22ITA01 - Asha UG-G1-4", organization_or_venue="IEEE Access",
                                        event_date="2025-07-15", impact_or_indexing="Scopus", badge_tag="Scopus"), category_name="Journal Publications")
    assert view["people"] == ["Authors", "Dr. A, Asha"]
    assert view["facts"] == [["Journal", "IEEE Access"], ["Published", "15 July 2025"], ["Indexing", "Scopus"]]      # the badge repeats the indexing


def test_missing_fields_are_recovered_from_the_raw_answers():
    raw = {"Student Name(s)": "Rohan, Anita", "Name of Competition / Award / Project / Event": "City Hackathon",
           "Organizing Institute / Company / Body": "IEEE", "Photo Link": ""}
    view = entry_details.describe(entry("sec_student", title="Untitled Submission", author_or_person="rohan@ita.edu",
                                        extra_data_json=json.dumps(raw)))
    assert view["title"] == "City Hackathon"
    assert view["people"] == ["Students", "Rohan, Anita"]
    assert ["Organised by", "IEEE"] in view["facts"]


def test_empty_answers_and_email_bylines_are_not_printed():
    view = entry_details.describe(entry("sec_faculty", author_or_person="someone@ita.edu", organization_or_venue="NA",
                                        grant_or_prize_amount="0", description="Nil"))
    assert view["people"] is None and view["facts"] == [] and view["notes"] == []


def test_amounts_and_dates():
    assert entry_details.money("100000") == "₹1,00,000"
    assert entry_details.money("12 lakhs") == "₹12,00,000"
    assert entry_details.money("1st Prize ($5,000)") == "1st Prize ($5,000)"
    assert entry_details.nice_date("2025-09") == "September 2025"
    assert entry_details.nice_date("October 2026") == "October 2026"
