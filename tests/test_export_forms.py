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
