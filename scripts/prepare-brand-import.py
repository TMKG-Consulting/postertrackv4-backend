"""Extract the workbook hierarchy using only Python's standard library."""
import collections
import json
from pathlib import Path
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile


def normalize(value):
    return " ".join(unicodedata.normalize("NFKC", value).split()).lower()


source = Path(sys.argv[1])
output = Path(sys.argv[2])
ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
with zipfile.ZipFile(source) as archive:
    strings = [
        "".join(node.itertext())
        for node in ET.fromstring(archive.read("xl/sharedStrings.xml")).findall("m:si", ns)
    ]
    styles = ET.fromstring(archive.read("xl/styles.xml"))
    fonts = styles.find("m:fonts", ns)
    xfs = styles.find("m:cellXfs", ns)
    sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))

groups = []
current = None
advertiser = None
advertiser_row = None
issues = []
for row in sheet.findall("m:sheetData/m:row", ns):
    number = int(row.attrib["r"])
    if number <= 4:
        continue
    for cell in row.findall("m:c", ns):
        if cell.attrib["r"] != f"A{number}":
            continue
        value_node = cell.find("m:v", ns)
        if value_node is None:
            continue
        value = strings[int(value_node.text)] if cell.attrib.get("t") == "s" else value_node.text
        value = value.strip()
        if not value:
            continue
        style = int(cell.attrib.get("s", "0"))
        bold = fonts[int(xfs[style].attrib["fontId"])].find("m:b", ns) is not None
        if style == 3 and bold:
            current = {"brand": value, "row": number, "mappings": [], "advertisersWithoutCategory": []}
            groups.append(current)
            advertiser = None
            advertiser_row = None
        elif style == 4 and bold and current is not None:
            advertiser = value
            advertiser_row = {"advertiser": value, "row": number, "hasCategory": False}
            current["advertisersWithoutCategory"].append(advertiser_row)
        elif style == 1 and not bold and current is not None and advertiser is not None:
            current["mappings"].append({"advertiser": advertiser, "category": value, "row": number})
            advertiser_row["hasCategory"] = True
        else:
            issues.append({"row": number, "value": value, "style": style})

if issues:
    raise ValueError(f"Unrecognized workbook hierarchy: {issues[:10]}")

combined = collections.OrderedDict()
for group in groups:
    entry = combined.setdefault(normalize(group["brand"]), {
        "brand": group["brand"], "rows": [], "mappings": {}, "incomplete": []
    })
    entry["rows"].append(group["row"])
    if not group["mappings"]:
        entry["incomplete"].append({"row": group["row"], "reason": "Brand has no complete mapping"})
    entry["incomplete"].extend(
        {"row": a["row"], "advertiser": a["advertiser"], "reason": "Advertiser has no category"}
        for a in group["advertisersWithoutCategory"] if not a["hasCategory"]
    )
    for mapping in group["mappings"]:
        key = (normalize(mapping["advertiser"]), normalize(mapping["category"]))
        entry["mappings"].setdefault(key, mapping)

eligible = []
skipped = []
for entry in combined.values():
    entry["mappings"] = list(entry["mappings"].values())
    if len(entry["mappings"]) == 1 and not entry["incomplete"]:
        mapping = entry["mappings"][0]
        eligible.append({"brand": entry["brand"], **mapping})
    else:
        entry["reason"] = "multiple mappings" if len(entry["mappings"]) > 1 else "incomplete mapping"
        skipped.append(entry)

result = {
    "source": str(source),
    "normalization": "NFKC, trim/collapse whitespace, lowercase for matching; retain original display spelling",
    "sourceBrandGroups": len(groups),
    "sourceMappingRows": sum(len(group["mappings"]) for group in groups),
    "distinctBrandNames": len(combined),
    "eligible": eligible,
    "skipped": skipped,
}
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps({
    "brandGroups": len(groups), "distinctBrandNames": len(combined),
    "mappingRows": result["sourceMappingRows"], "eligible": len(eligible),
    "skippedReasons": dict(collections.Counter(entry["reason"] for entry in skipped)),
    "manifest": str(output),
}))
