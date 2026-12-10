"""'Export forms' (Admin) and import_forms.py: a change made on a running site reaches the shipped definition files."""
import json
import os
import shutil
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import import_forms  # noqa: E402
from backend.master import definitions as D  # noqa: E402
from database.master_db import db  # noqa: E402
from tests.test_entry import client, token, world  # noqa: E402,F401
from tests.test_it_matrix_forms import world as world_matrix  # noqa: E402,F401


def test_only_the_admin_can_export_and_the_file_holds_the_published_forms(world_matrix):
    assert client.get("/api/defs/export").status_code in (401, 403)
    from tests.test_it_matrix_forms import user  # noqa: F401
    with db() as c:
        from backend.master.auth import set_staff_password
        set_staff_password(c, "ADMIN", "Matrix-Pass-1")
    r = client.post("/api/auth/login", json={"id": "ADMIN", "password": "Matrix-Pass-1"})
    admin = {"Authorization": "Bearer " + r.json()["token"]}
    staff = client.post("/api/auth/login", json={"id": "EMP001", "password": "Matrix-Pass-1"}).json()["token"]
    assert client.get("/api/defs/export", headers={"Authorization": "Bearer " + staff}).status_code == 403
    out = client.get("/api/defs/export", headers=admin)
    assert out.status_code == 200 and "attachment" in out.headers["content-disposition"]
    doc = out.json()
    assert doc["app"] == "it-matrix-forms" and list(doc["forms"]) == D.FORM_IDS and doc["placement"] and doc["sections"]


def test_an_edit_made_on_a_site_is_written_back_into_the_shipped_files(world_matrix, tmp_path, monkeypatch):
    with db() as c:                                        # the Admin adds a category and publishes it
        D.apply_op(c, "form_research", "add_category", {"name": "Patent Licensed", "section_id": "sec_research"}, "ADMIN")
        D.publish(c, "form_research", "ADMIN")
        doc = D.export_all(c)
    assert "Patent Licensed" in doc["forms"]["form_research"]["categories"]
    src = tmp_path / "export.json"
    src.write_text(json.dumps(doc), encoding="utf-8")
    ship, defaults = tmp_path / "master_forms.json", tmp_path / "defaults"
    defaults.mkdir()
    real = os.path.join(os.path.dirname(D.__file__), "..", "..", "config")
    shutil.copy(os.path.join(real, "master_forms.json"), ship)
    for name in ("form_mappings.json", "section_categories.json"):
        shutil.copy(os.path.join(real, "defaults", name), defaults / name)
    before = json.loads(ship.read_text(encoding="utf-8"))
    monkeypatch.setattr(D, "SPEC_FILE", str(ship))
    monkeypatch.setattr(import_forms, "MAPPINGS", str(defaults / "form_mappings.json"))
    monkeypatch.setattr(import_forms, "SECTIONS", str(defaults / "section_categories.json"))
    import_forms.main([str(src), "--dry-run"])
    assert json.loads(ship.read_text(encoding="utf-8")) == before                         # a dry run writes nothing
    import_forms.main([str(src)])
    after = json.loads(ship.read_text(encoding="utf-8"))
    assert "Patent Licensed" in after["forms"]["form_research"]["categories"] and after["version"] != before["version"]
    assert "shipped_version" not in after["forms"]["form_research"]
    sections = json.loads((defaults / "section_categories.json").read_text(encoding="utf-8"))
    assert "Patent Licensed" in json.dumps(sections) and "Patent Licensed" in (defaults / "form_mappings.json").read_text(encoding="utf-8")
    assert import_forms.next_version("3.7") == "3.8" and import_forms.next_version("9.9") == "9.10"


def test_the_admin_can_import_a_file_after_seeing_what_changes(world_matrix):
    with db() as c:                                        # "the other site": a new category, exported; then this site goes back
        before = D.current_specs_from(c)["forms"]["form_research"]["categories"]
        version = c.execute("SELECT version FROM form_definitions WHERE form_id = 'form_research' AND status = 'published'").fetchone()[0]
        D.apply_op(c, "form_research", "add_category", {"name": "Patent Licensed", "section_id": "sec_research"}, "ADMIN")
        D.publish(c, "form_research", "ADMIN")
        doc = D.export_all(c)
        D.restore(c, "form_research", version, "ADMIN")
        D.publish(c, "form_research", "ADMIN")
        from backend.master.auth import set_staff_password
        set_staff_password(c, "ADMIN", "Matrix-Pass-1")
        set_staff_password(c, "EMP001", "Matrix-Pass-1")
    token_of = lambda who: {"Authorization": "Bearer " + client.post("/api/auth/login", json={"id": who, "password": "Matrix-Pass-1"}).json()["token"]}
    admin = token_of("ADMIN")
    send = lambda body, h=admin: client.post("/api/defs/import", json=body, headers=h)
    assert send({"doc": doc, "apply": True}, token_of("EMP001")).status_code == 403
    assert send({"doc": {"hello": 1}}).status_code == 400
    assert send({"doc": {**doc, "forms": {"form_research": {"title": "x"}}}}).status_code == 400
    categories = lambda: D.current_specs()["forms"]["form_research"]["categories"]
    preview = send({"doc": doc}).json()
    assert [c["form_id"] for c in preview["changes"]] == ["form_research"] and preview["changes"][0]["new_categories"] == ["Patent Licensed"]
    assert categories() == before                                                          # looking changes nothing
    with db() as c:
        D.get_draft(c, "form_research", "ADMIN")
    assert send({"doc": doc, "apply": True}).status_code == 400 and categories() == before   # unpublished work here is not run over
    with db() as c:
        D.discard_draft(c, "form_research", "ADMIN")
    assert send({"doc": doc, "apply": True}).status_code == 200
    assert categories() == before + ["Patent Licensed"]
    assert send({"doc": doc}).json()["changes"] == []
