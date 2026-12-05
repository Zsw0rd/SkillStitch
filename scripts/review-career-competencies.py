"""Compare two official O*NET JSON releases for occupations in the career catalogue."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

CATALOGUE = Path(__file__).resolve().parents[1] / "ml/data/careers/catalogue.json"
FILES = ("occupation_data", "essential_skills", "transferable_skills", "software_skills")
ARCHIVE = "https://www.onetcenter.org/db_releases.html"
LICENSE = "https://creativecommons.org/licenses/by/4.0/"
PUBLISHER = "U.S. Department of Labor, Employment and Training Administration"


def version_arg(value):
    if not re.fullmatch(r"[0-9]{1,2}\.[0-9]{1,2}", value):
        raise argparse.ArgumentTypeError("Use an O*NET release number such as 31.0.")
    return value


def read_file(release, name):
    url = f"https://www.onetcenter.org/dl_files/database/db_{release.replace('.', '_')}_json/{name}.json"
    request = Request(url, headers={"User-Agent": "SkillStitch competency release review"})
    with urlopen(request, timeout=30) as response:
        payload = response.read(32 * 1024 * 1024 + 1)
    if len(payload) > 32 * 1024 * 1024:
        raise ValueError(f"{name} exceeds the review file limit.")
    data = json.loads(payload.decode("utf-8-sig"))
    rows = data["row"]
    if not isinstance(rows, list) or not rows:
        raise ValueError(f"{name} has no rows.")
    return rows, {"url": url, "sha256": sha256(payload).hexdigest()}


def load_release(release, codes):
    metadata, titles = {}, {}
    skills = defaultdict(dict)
    software = defaultdict(set)
    for name in FILES:
        rows, metadata[name] = read_file(release, name)
        for row in rows:
            code = row["onetsoc_code"]
            if code not in codes:
                continue
            if name == "occupation_data":
                titles[code] = row["title"]
            elif name == "software_skills":
                if row["in_demand"] == "Y":
                    software[code].add(row["workplace_example"])
            elif row["scale_id"] == "IM" and row.get("recommend_suppress") != "Y" and row.get("not_relevant") != "Y":
                skills[code][row["element_id"]] = {"name": row["element_name"], "importance": float(row["data_value"])}
    return {"release": release, "files": metadata, "titles": titles, "skills": skills, "software": software}


def review(catalogue, before, after):
    rows = []
    for role in catalogue["roles"]:
        code = role["occupation"]["code"]
        old_skills = before["skills"].get(code, {})
        new_skills = after["skills"].get(code, {})
        old_software = before["software"].get(code, set())
        new_software = after["software"].get(code, set())
        rows.append({
            "career": role["name"],
            "occupation_code": code,
            "catalogue_title": role["occupation"]["title"],
            "previous_title": before["titles"].get(code),
            "candidate_title": after["titles"].get(code),
            "candidate_title_matches_catalogue": after["titles"].get(code) == role["occupation"]["title"],
            "catalogue_skill_keys": [requirement["skill"] for requirement in role["requirements"]],
            "importance_changes": [
                {"element": key, "previous": old_skills.get(key), "candidate": new_skills.get(key)}
                for key in sorted(old_skills.keys() | new_skills.keys()) if old_skills.get(key) != new_skills.get(key)
            ],
            "software_in_demand_added": sorted(new_software - old_software),
            "software_in_demand_removed": sorted(old_software - new_software),
        })
    return rows


def main():
    catalogue = json.loads(CATALOGUE.read_text(encoding="utf-8"))
    default = re.search(r"O\*NET ([0-9.]+) Database", catalogue["sources"][0]["name"])[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=version_arg, default=default)
    parser.add_argument("--candidate", type=version_arg, required=True)
    args = parser.parse_args()
    codes = {role["occupation"]["code"] for role in catalogue["roles"]}
    with ThreadPoolExecutor(max_workers=2) as pool:
        baseline = pool.submit(load_release, args.baseline, codes)
        candidate = baseline if args.candidate == args.baseline else pool.submit(load_release, args.candidate, codes)
        before, after = baseline.result(), candidate.result()
    rows = review(catalogue, before, after)
    print(json.dumps({
        "catalogue_version": catalogue["version"],
        "publisher": PUBLISHER,
        "license": LICENSE,
        "archive": ARCHIVE,
        "geography": "US",
        "scope": "Filtered O*NET occupation titles, non-suppressed importance ratings and in-demand software examples. SkillStitch added role mappings and change summaries. Review changes with employers before updating competency targets.",
        "baseline": {key: before[key] for key in ("release", "files")},
        "candidate": {key: after[key] for key in ("release", "files")},
        "career_count": len(rows),
        "roles": rows,
    }, indent=2, ensure_ascii=True))


if __name__ == "__main__":
    main()
