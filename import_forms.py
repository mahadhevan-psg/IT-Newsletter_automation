r"""
Bring the form definitions of a running site into this repository.

  1. On the site: Software customization -> "Export forms" (Admin). It downloads it-matrix-forms-<date>.json.
  2. Here:        python import_forms.py path\to\it-matrix-forms-<date>.json
  3. Review with `git diff`, commit and push. A site whose forms the Admin has never edited then takes the new edition when it updates.

What it writes (the shipped files, the only definition files that are tracked):
  config/master_forms.json                 the five forms and the placement diary, with the shipped version raised by 0.1
  config/defaults/form_mappings.json       the newsletter studio's starting mappings, rebuilt from those forms
  config/defaults/section_categories.json  the newsletter sections, from the export

Nothing else is touched: not the database, not the other config files. Use --dry-run to see what would change without writing.
"""
import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
MAPPINGS = os.path.join(ROOT, "config", "defaults", "form_mappings.json")
SECTIONS = os.path.join(ROOT, "config", "defaults", "section_categories.json")


def read(path):
    raw = open(path, encoding="utf-8", newline="").read()
    return raw, json.loads(raw)


def write(path, obj, raw, indent):
    text = json.dumps(obj, indent=indent, ensure_ascii=False)
    if "\r\n" in raw:
        text = text.replace("\n", "\r\n")
    if raw.endswith("\n"):
        text += "\r\n" if "\r\n" in raw else "\n"
    open(path, "w", encoding="utf-8", newline="").write(text)


def next_version(v):
    head, _, tail = str(v or "1.0").rpartition(".")
    return f"{head}.{int(tail) + 1}" if tail.isdigit() and head else f"{v}.1"


def check(doc):
    if not isinstance(doc, dict) or doc.get("app") != "it-matrix-forms":
        sys.exit("This is not a file made by 'Export forms'.")
    if not doc.get("forms") or not doc.get("placement") or not doc.get("sections"):
        sys.exit("The export is incomplete (forms, placement or sections are missing). Export it again.")


def describe(old, new):
    lines = []
    for fid, spec in new["forms"].items():
        was = old["forms"].get(fid, {})
        added = [c for c in spec["categories"] if c not in was.get("categories", [])]
        gone = [c for c in was.get("categories", []) if c not in spec["categories"]]
        ident = lambda q: (q["q"], q.get("key"), tuple(q.get("cats") or []))          # ids differ between the export and the shipped file; what a question asks does not
        qa = {ident(q) for q in spec["questions"]}
        qb = {ident(q) for q in was.get("questions", [])}
        if added or gone or qa != qb:
            lines.append(f"  {spec['title']}: {len(spec['categories'])} categories"
                         + (f", new: {', '.join(added)}" if added else "") + (f", removed: {', '.join(gone)}" if gone else "")
                         + f", {len(qa - qb)} fields added, {len(qb - qa)} gone")
    return lines or ["  (no differences from the shipped files)"]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("export", help="the file downloaded with 'Export forms'")
    ap.add_argument("--dry-run", action="store_true", help="show what would change, write nothing")
    a = ap.parse_args(argv)
    doc = json.load(open(a.export, encoding="utf-8"))
    check(doc)

    from backend.master import definitions as D, studio_sync as S
    raw, shipped = read(D.SPEC_FILE)
    forms = {}
    for fid in D.FORM_IDS:
        if fid not in doc["forms"]:
            sys.exit(f"The export has no '{fid}'.")
        spec = dict(doc["forms"][fid])
        spec.pop("shipped_version", None)                       # the running site's own bookkeeping, not part of the definition
        spec["questions"] = [{k: v for k, v in q.items() if k != "fid"} for q in spec["questions"]]    # ids are handed out again when the file is loaded
        forms[fid] = spec
    placement = dict(doc["placement"])
    placement.pop("shipped_version", None)
    new = {"version": next_version(shipped.get("version")), "forms": forms, "placement": placement}

    print(f"Shipped definitions {shipped.get('version')} -> {new['version']}")
    print("\n".join(describe(shipped, new)))
    if a.dry_run:
        print("Dry run: nothing written.")
        return

    write(D.SPEC_FILE, new, raw, 1)
    specs = {"forms": {fid: D._ids(json.loads(json.dumps(sp))) for fid, sp in forms.items()}}
    raw_m, base = read(MAPPINGS)
    raw_s, _ = read(SECTIONS)
    sections = doc["sections"]
    sections.pop("shipped_version", None)
    specs["sections"] = sections
    mappings = S.build_mappings(specs, base)
    write(MAPPINGS, mappings, raw_m, 2)
    built = S.build_sections(specs, sections, mappings)
    live = {c for sp in forms.values() for c in sp["categories"]}
    dropped = {c for sp in shipped["forms"].values() for c in sp["categories"]} - live          # categories this import merged or removed
    for sec in built["sections"]:                                # they no longer start a new installation's newsletter (older, untouched ones stay)
        sec["subcategories"] = [c for c in sec.get("subcategories", []) if c["name"] not in dropped]
    write(SECTIONS, built, raw_s, 2)
    print("Written: config/master_forms.json, config/defaults/form_mappings.json, config/defaults/section_categories.json")
    print("Next: git diff, then commit and push.")


if __name__ == "__main__":
    main()
