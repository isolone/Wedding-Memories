from __future__ import annotations

import csv
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from PIL import Image, ImageCms, ImageDraw, PngImagePlugin

TOOL = Path(__file__).with_name("photo_intake.py")


class IntakeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo, self.source, self.workspace = [self.root / n for n in ("site", "incoming", "private")]
        self.docs = self.repo / "docs"
        self.source.mkdir()
        for directory in ("data", "assets/photos", "assets/thumbs"):
            (self.docs / directory).mkdir(parents=True)
        self.album = "portraits-details"
        self.put(self.docs / "data/albums.json",
                 [{"id": self.album, "title": "Synthetic", "coverPhotoId": "photo-001"}])
        row = dict(id="photo-001", width=16, height=20, src="assets/photos/001.webp", thumb="assets/thumbs/001.webp",
                   alt="Existing", albumIds=[self.album])
        self.index = self.docs / "data/photos.json"
        self.put(self.index, [row])
        for name in (row["src"], row["thumb"]):
            Image.new("RGB", (16,20), "#333333").save(self.docs / name)
        self.before = self.site()
        existing = self.root / "already-approved.jpg"
        Image.new("RGB",(14,20),"red").save(existing)
        shutil.copyfile(existing, self.source / "01-known.jpg")
        self.registry = self.root / "inventories.csv"
        with self.registry.open("w", newline="", encoding="utf-8") as file:
            csv.writer(file).writerows([["id","sha256"],["337",hashlib.sha256(existing.read_bytes()).hexdigest()]])
        with io.BytesIO() as raw:
            image = Image.new("RGB",(1440,810),"#242218")
            dc = ImageDraw.Draw(image)
            dc.rectangle((10,20,800,400), fill="#a96c5a")
            dc.rectangle((950,430,1400,810), fill="#30a3c4")
            exif = Image.Exif()
            exif[274] = 6
            exif[270] = "NEVER COPY THIS PERSONAL METADATA"
            exif[315] = "PRIVATE PERSON"
            icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
            image.save(raw, "JPEG", quality=86, exif=exif, icc_profile=icc)
            (self.source / "02-new.jpg").write_bytes(raw.getvalue())
            (self.source / "03-new-repeat.jpg").write_bytes(raw.getvalue())
        (self.source / "04-corrupt.jpg").write_text("missing image", encoding="utf-8")
        Image.new("RGB",(30,24),"#222211").save(self.source / "05-pending.png")
        Image.new("RGB",(35,26),"#777711").save(self.source / "06-sensitive.webp")
        self.batch = self.workspace / "trial"

    @staticmethod
    def put(file, content):
        file.write_text(json.dumps(content, ensure_ascii=False), encoding="utf-8")

    @staticmethod
    def get(file):
        return json.loads(file.read_text(encoding="utf-8"))

    def site(self):
        return {p.relative_to(self.docs).as_posix():p.read_bytes() for p in self.docs.rglob("*") if p.is_file()}

    def run_tool(self, *args, ok=True, batch="trial"):
        done = subprocess.run([sys.executable, "-B", str(TOOL), "--repo", str(self.repo), "--workspace",
                               str(self.workspace), *map(str,args), "--batch",batch],
                              capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
        if ok:
            self.assertEqual(done.returncode,0,done.stderr)
        else:
            self.assertNotEqual(done.returncode,0,done.stdout)
        return done

    def prepare(self):
        self.run_tool("prepare", "--source", self.source, "--album", self.album, "--known", self.registry)
        return self.get(self.batch / "inventory.json")["items"]

    def approve(self, privacy="clear"):
        file = self.batch / "approval.json"
        review = self.get(file)
        review[0].update(decision="approve", privacy=privacy, description="Фигура из двух цветных прямоугольников")
        review[2].update(decision="reject", privacy="sensitive", description="Synthetic sensitive placeholder")
        self.put(file,review)

    def test_prepare_orientation_privacy_duplicates_and_undo(self):
        src_before = {p.name:p.read_bytes() for p in self.source.iterdir()}
        items = self.prepare()
        self.assertEqual([x["status"] for x in items],
                         ["duplicate-bytes","awaiting-review","duplicate-bytes","rejected","awaiting-review","awaiting-review"])
        self.assertEqual(items[1]["id"], "photo-338")
        self.assertEqual(items[1]["orientedSize"],[810,1440])
        self.assertEqual(self.site(), self.before)
        self.run_tool("apply", ok=False)  # Missing --confirm
        self.run_tool("apply", "--confirm", ok=False)  # Nothing approved
        self.approve(privacy="sensitive")
        self.run_tool("apply", "--confirm", ok=False)
        self.assertEqual(self.site(), self.before)
        self.approve()
        check = json.loads(self.run_tool("check").stdout)
        self.assertEqual(check["approved"], 1)
        self.assertEqual(self.site(), self.before)
        self.run_tool("apply", "--confirm")
        after = self.get(self.index)
        self.assertEqual([p["id"] for p in after],["photo-001","photo-338"])
        self.assertNotIn("originalName",after[1])
        self.assertNotIn("originalUrl",after[1])
        for key in ("src","thumb"):
            with Image.open(self.docs/after[1][key]) as im:
                self.assertEqual(im.format,"WEBP")
                self.assertLess(abs(im.width/im.height - 810/1440), 0.003)
                self.assertFalse(any(k in im.info for k in ("exif","icc_profile","xmp")))
        receipt = self.get(self.batch/"receipt.json")
        self.assertEqual(check["siteBytes"], receipt["projectedSiteBytes"])
        self.assertEqual(receipt["projectedSiteBytes"],sum(map(len,self.site().values())))
        self.assertEqual({p.name:p.read_bytes() for p in self.source.iterdir()}, src_before)
        self.run_tool("prepare","--source",self.source,"--album",self.album,"--known",self.registry,batch="again")
        again = self.get(self.workspace/"again/inventory.json")["items"]
        self.assertEqual(again[1]["status"],"duplicate-bytes")
        self.run_tool("undo","--confirm")
        self.assertEqual(self.site(), self.before)

    def test_stale_catalogue_and_tampered_derivative_refused(self):
        self.prepare()
        self.approve()
        self.index.write_bytes(self.index.read_bytes()+b"\n")
        changed = self.site()
        self.run_tool("apply","--confirm",ok=False)
        self.assertEqual(self.site(),changed)
        self.index.write_bytes(self.before["data/photos.json"])
        (self.batch/"thumbs/338.webp").write_bytes(b"corrupt")
        self.run_tool("apply","--confirm",ok=False)
        self.assertEqual(self.site(), self.before)

    def test_undo_refuses_edited_asset(self):
        self.prepare()
        self.approve()
        self.run_tool("apply","--confirm")
        (self.docs/"assets/photos/338.webp").write_bytes(b"external edit")
        changed = self.site()
        self.run_tool("undo","--confirm",ok=False)
        self.assertEqual(self.site(),changed)

    def test_workspace_inside_site_refused(self):
        self.workspace = self.docs/"private"
        self.run_tool("prepare","--source",self.source,"--album",self.album,"--known",self.registry,ok=False)
        self.assertEqual(self.site(),self.before)

    def test_decoded_duplicate_despite_different_metadata(self):
        image = Image.new("RGB", (43, 21), "#12233f")
        for i in range(2):
            metadata = PngImagePlugin.PngInfo()
            metadata.add_text("Comment", "Synthetic " + str(i))
            image.save(self.source / f"07-{i}.png", pnginfo=metadata)
        items = self.prepare()
        first, second = items[-2:]
        self.assertNotEqual(first["sourceSHA256"], second["sourceSHA256"])
        self.assertEqual(first["pixelSHA256"], second["pixelSHA256"])
        self.assertEqual(first["status"], "awaiting-review")
        self.assertEqual(second["status"], "duplicate-pixels")


if __name__ == "__main__":
    unittest.main(verbosity=2)
