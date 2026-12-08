import re, sys, os, html
d, out = sys.argv[1], sys.argv[2]
paras = []
for f in ["index_split_000.html","index_split_001.html","index_split_002.html","index_split_003.html"]:
    t = open(os.path.join(d,f), encoding="utf-8").read()
    for m in re.finditer(r"<(p|h2|h3)\b[^>]*>(.*?)</\1>", t, re.S):
        if m.group(1) != "p": continue
        s = html.unescape(re.sub(r"<[^>]+>", "", m.group(2)))
        s = re.sub(r"\s+", " ", s).strip()
        if s: paras.append(s)
lines = []
for s in paras:
    if re.match(r"CAPÍTULO [A-Z]", s):
        lines.append(["H", s]); continue
    if lines and lines[-1][0] == "P" and not re.search(r"[.!?:;»\"”)—-]$", lines[-1][1]) and not s.startswith("-"):
        lines[-1][1] += " " + s; continue
    lines.append(["P", s])
with open(out, "w", encoding="utf-8") as fo:
    for k, s in lines: fo.write(f"{k}|{s}\n")
print(sum(1 for k,_ in lines if k=="H"), "chapters,", sum(1 for k,_ in lines if k=="P"), "paragraphs")
