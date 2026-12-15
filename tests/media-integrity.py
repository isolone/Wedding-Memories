"""Read-only publication checks. Run with Python 3 and Pillow."""
import argparse
from functools import lru_cache
import json
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
MEDIA_SUFFIXES = {".mp4", ".mov", ".mkv", ".heic", ".dng", ".csv", ".zip", ".bundle", ".pem", ".key"}
SENSITIVE = re.compile(r"n7soAcvRnLmJuA|(?<![A-Za-z0-9])[A-Z]:[\\/]|-----BEGIN [A-Z ]*PRIVATE KEY|github_pat_[A-Za-z0-9_]{40,}", re.I)

@lru_cache(maxsize=None)
def names(directory):
    return {entry.name for entry in directory.iterdir()}

def check_file(relative):
    assert isinstance(relative, str) and relative and "\\" not in relative, relative
    parts = Path(relative).parts
    assert parts and ".." not in parts and not Path(relative).is_absolute(), relative
    current = DOCS
    for part in parts:
        assert part in names(current), f"Missing or case mismatch: {relative}"
        current = current / part
    assert current.is_file() and current.resolve().is_relative_to(DOCS)
    return current

class Document(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids = set()
        self.references = []
        self.robots = False

    def handle_starttag(self, tag, attributes):
        pairs = dict(attributes)
        if 'id' in pairs:
            element_id = pairs['id']
            assert element_id not in self.ids, f"Duplicate id: {element_id}"
            self.ids.add(element_id)
        if tag == 'meta' and pairs.get('name') == 'robots':
            self.robots = pairs.get('content') == 'noindex, nofollow'
        self.references.extend(pairs[k] for k in ('src', 'href') if pairs.get(k))
        for k in ('srcset', 'imagesrcset'):
            if pairs.get(k):
                self.references.extend(fragment.strip().split()[0] for fragment in pairs[k].split(','))

def verify():
    tree = [file for file in DOCS.rglob("*") if file.is_file()]
    coded = {".html",".js",".css",".json"}
    for f in tree:
        assert f.suffix.lower() not in MEDIA_SUFFIXES and not any(
            x.startswith(".") and x != ".nojekyll" for x in f.relative_to(DOCS).parts), str(f.relative_to(DOCS))
        if f.suffix.lower() in coded and '/vendor/' not in f.as_posix():
            assert not SENSITIVE.search(f.read_text('utf-8-sig')), str(f.relative_to(DOCS))
    pages = {}
    for f in DOCS.glob('*.html'):
        parser = Document()
        parser.feed(f.read_text('utf-8-sig'))
        assert parser.robots, f.name
        pages[f.name] = parser
    for name, parser in pages.items():
        for ref in parser.references:
            if ref == 'data:,':
                continue
            u = urlsplit(ref)
            if u.scheme or u.netloc:
                assert u.scheme == 'https' and u.netloc, name
                continue
            if u.path:
                assert not u.path.startswith('/'), (name, ref)
                check_file(unquote(u.path))
            if u.fragment and (not u.path or u.path in pages):
                assert u.fragment in pages[u.path or name].ids, (name, ref)
    rows = json.loads((DOCS/'data/photos.json').read_text('utf8'))
    decoded = 0
    for row in rows:
        for field in ('src','thumb','large'):
            path = check_file(row[field])
            with Image.open(path) as image:
                image.load()
                assert image.format == 'WEBP'
                assert not image.getexif() and not image.info.get('xmp'), row['id']
                if field == 'src':
                    assert image.size == (row['width'],row['height']), row['id']
                elif field == 'large':
                    assert image.size == (row['largeWidth'],row['largeHeight']), row['id']
                    assert max(image.size) <= 3840 and image.width >= row['width'], row['id']
                    assert abs((image.width/image.height)/(row['width']/row['height'])-1)<0.002, row['id']
                elif 'thumbWidth' in row:
                    assert image.size == (row['thumbWidth'],row['thumbHeight']), row['id']
                else:
                    assert abs((image.width/image.height)/(row['width']/row['height'])-1)<0.015, row['id']
            decoded += 1
    return {'pages':len(pages),'photos':len(rows),'decoded':decoded,
            'publishFiles':len(tree),'publishBytes':sum(f.stat().st_size for f in tree)}

if __name__ == '__main__':
    args=argparse.ArgumentParser(description=__doc__)
    args.add_argument('--report',type=Path)
    opt=args.parse_args()
    output=json.dumps(verify(),indent=2)
    if opt.report:
        opt.report.parent.mkdir(parents=True,exist_ok=True)
        opt.report.write_text(output+'\n',encoding='utf8')
    print(output)
