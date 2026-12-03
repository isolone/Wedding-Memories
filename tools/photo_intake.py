#!/usr/bin/env python3
"""Prepare a private intake batch, then apply or undo approved web copies."""
import argparse
import csv
import hashlib
import io
import json
import os
import re
import sys
import tempfile
import warnings
from contextlib import contextmanager
from pathlib import Path

from PIL import Image, ImageCms, ImageOps

FORMATS = {"JPEG", "PNG", "WEBP", "TIFF"}
BATCH_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,62}")
ID = re.compile(r"photo-(\d+)")
SHA = re.compile(r"[a-fA-F0-9]{64}")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def encode(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def atomic(path, content):
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
            temp = Path(handle.name)
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, path)
    finally:
        if temp:
            temp.unlink(missing_ok=True)


def save(path, data):
    atomic(path, encode(data))


def positive_path(parent, candidate):
    value = parent / candidate
    if not value.resolve().is_relative_to(parent.resolve()) or value.is_symlink():
        raise ValueError(f"Unsafe path: {candidate}")
    return value


def catalog(docs):
    photos = read(docs / "data/photos.json")
    albums = read(docs / "data/albums.json")
    if len({row["id"] for row in photos}) != len(photos):
        raise ValueError("Current catalogue has duplicate IDs.")
    if not albums:
        raise ValueError("The catalogue has no albums.")
    return photos, {row["id"]: row["title"] for row in albums}


def source_inventory(files):
    """Read legacy inventories as hashes only, including excluded originals."""
    hashes, pixels, reserved = set(), set(), set()
    for file in files:
        with file.open(encoding="utf-8-sig", newline="") as stream:
            table = csv.DictReader(stream)
            if "sha256" not in (table.fieldnames or []):
                raise ValueError(f"CSV has no sha256 column: {file.name}")
            for row in table:
                raw = row.get("sha256", "")
                if not SHA.fullmatch(raw):
                    raise ValueError(f"Invalid source hash in {file.name}")
                hashes.add(raw.lower())
                if SHA.fullmatch(row.get("pixel_sha256") or ""):
                    pixels.add(row["pixel_sha256"].lower())
                number = row.get("id", "")
                if number.isascii() and number.isdigit():
                    reserved.add(int(number))
                match = ID.fullmatch(number)
                if match:
                    reserved.add(int(match[1]))
    return hashes, pixels, reserved


def past_batches(workspace):
    for receipt in workspace.glob("*/receipt.json"):
        if receipt.is_symlink() or not receipt.resolve().is_relative_to(workspace):
            raise ValueError("Receipt must be inside the private workspace.")
        data = read(receipt)
        for row in data["entries"]:
            yield data.get("undone", False), row


def decode(path):
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(path) as image:
            if image.format not in FORMATS or getattr(image, "n_frames", 1) != 1:
                raise ValueError("Unsupported format or multiple frames.")
            actual_format = image.format
            image.verify()
        with Image.open(path) as image:
            image.load()
            orientation = image.getexif().get(274, 1)
            if orientation not in range(1, 9):
                raise ValueError("Unsupported EXIF orientation.")
            oriented = ImageOps.exif_transpose(image)
    profile = oriented.info.get("icc_profile", b"")
    # Match the archive's decoded RGB digest, before transforming colour.
    pixels = hashlib.sha256(str(oriented.size).encode() + profile)
    for top in range(0, oriented.height, 128):
        pixels.update(oriented.crop((0, top, oriented.width, min(oriented.height, top + 128))).tobytes())
    rgba = oriented.convert("RGBA") if "A" in oriented.getbands() or "transparency" in oriented.info else None
    if profile:
        incoming = ImageCms.getOpenProfile(io.BytesIO(profile))
        working = oriented.convert("RGB") if oriented.mode in ("RGBA", "RGBa", "PA", "P") else oriented
        clean = ImageCms.profileToProfile(working, incoming, ImageCms.createProfile("sRGB"), outputMode="RGB")
    else:
        if oriented.mode in ("CMYK", "LAB"):
            raise ValueError("Colour profile is required for CMYK and LAB.")
        clean = oriented.convert("RGB")
    if rgba:
        clean.putalpha(rgba.getchannel("A"))
    clean.info.clear()
    return clean, actual_format, orientation, pixels.hexdigest()


def variant(image, size, quality, output):
    scaled = image.copy()
    scaled.thumbnail((size, size), Image.Resampling.LANCZOS)
    scaled.save(output, "WEBP", quality=quality, method=4)
    with Image.open(output) as check:
        check.load()
        if check.size != scaled.size or any(key in check.info for key in ("exif", "xmp", "icc_profile")):
            raise ValueError("Public derivative failed its metadata or size check.")
    return {"size": list(scaled.size), "bytes": output.stat().st_size, "sha256": digest(output)}


def site_bytes(docs):
    return sum(file.stat().st_size for file in docs.rglob("*") if file.is_file())


def prepare(args, docs, workspace, batch):
    source = args.source.resolve(strict=True)
    if not source.is_dir() or workspace.is_relative_to(source) or source.is_relative_to(docs.parent):
        raise ValueError("Use an external source folder and a separate intake workspace.")
    photos, albums = catalog(docs)
    if args.album not in albums:
        raise ValueError("Choose an existing album ID: " + ", ".join(albums))
    hashes, pixels, reserved = source_inventory(args.known)
    if photos and not hashes:
        raise ValueError("Provide the original archive inventories using --known.")
    for undone, entry in past_batches(workspace):
        reserved.add(int(ID.fullmatch(entry["id"])[1]))
        if not undone:
            hashes.add(entry["sourceSHA256"])
            pixels.add(entry["pixelSHA256"])
    for row in photos:
        match = ID.fullmatch(row["id"])
        if match:
            reserved.add(int(match[1]))
        for field in ("src", "thumb"):
            hashes.add(digest(positive_path(docs, row[field])))
    candidates, inventory = [], []
    next_number = max(reserved, default=0) + 1
    catalogue_path = docs / "data/photos.json"
    baseline = {"photosSHA256": digest(catalogue_path), "albumsSHA256": digest(docs / "data/albums.json")}
    batch.mkdir(parents=False, exist_ok=False)
    (batch / "photos").mkdir()
    (batch / "thumbs").mkdir()
    seen_hashes, seen_pixels = set(hashes), set(pixels)
    for src in sorted(source.rglob("*"), key=lambda file: file.relative_to(source).as_posix().casefold()):
        if not src.is_file():
            continue
        row = {"file": src.relative_to(source).as_posix()}
        inventory.append(row)
        try:
            if src.is_symlink() or not src.resolve().is_relative_to(source):
                raise ValueError("Link leaves the source folder.")
            row.update(bytes=src.stat().st_size, sourceSHA256=digest(src))
            if row["sourceSHA256"] in seen_hashes:
                row["status"] = "duplicate-bytes"
                continue
            image, fmt, orientation, pixel_sha = decode(src)
            row.update(format=fmt, orientation=orientation, orientedSize=list(image.size), pixelSHA256=pixel_sha)
            if pixel_sha in seen_pixels:
                row["status"] = "duplicate-pixels"
                continue
            number = f"{next_number:03d}"
            row["id"] = "photo-" + number
            outputs = {}
            for directory, size, quality in (("photos", 2560, 90), ("thumbs", 640, 84)):
                name = number + ".webp"
                outputs[directory] = variant(image, size, quality, batch / directory / name)
            row.update(status="awaiting-review", outputs=outputs)
            seen_hashes.add(row["sourceSHA256"])
            seen_pixels.add(pixel_sha)
            next_number += 1
            candidates.append({"id": row["id"], "albumId": args.album, "description": "",
                               "decision": "pending", "privacy": "unchecked"})
        except (OSError, ValueError, SyntaxError, ImageCms.PyCMSError, Image.DecompressionBombError,
                Image.DecompressionBombWarning) as error:
            if "id" in row:
                name = row.pop("id").removeprefix("photo-") + ".webp"
                for variant_dir in ("photos", "thumbs"):
                    (batch / variant_dir / name).unlink(missing_ok=True)
            row.update(status="rejected", reason=str(error))
    base_bytes = site_bytes(docs)
    projected = sum(a["bytes"] for row in inventory for a in row.get("outputs", {}).values())
    save(batch / "inventory.json", {"baseline": baseline, "items": inventory})
    save(batch / "approval.json", candidates)
    summary = {"found": len(inventory), "awaitingApproval": len(candidates),
               "duplicates": sum(row["status"].startswith("duplicate-") for row in inventory),
               "rejected": sum(row["status"] == "rejected" for row in inventory),
               "currentSiteBytes": base_bytes, "candidateWebPBytes": projected,
               "projectedSiteBytes": base_bytes + projected}
    save(batch / "size-preview.json", summary)
    print(json.dumps(summary, indent=2))


@contextmanager
def lock(repo):
    private = repo / ".local-preview"
    private.mkdir(exist_ok=True)
    path = private / "photo-intake.lock"
    with path.open("xb"):
        pass
    try:
        yield
    finally:
        path.unlink()


def approved_rows(batch, manifest, photos, albums):
    rows = {r["id"]: r for r in manifest["items"] if r["status"] == "awaiting-review"}
    taken = {r["id"] for r in photos}
    entries, approved = [], []
    for review in read(batch / "approval.json"):
        if review["decision"] != "approve":
            continue
        key = review["id"]
        description = review["description"].strip()
        album = review["albumId"]
        if (key in taken or key not in rows or not ID.fullmatch(key) or album not in albums
                or review["privacy"] != "clear" or not description or len(description) > 400
                or any(ord(char) < 32 or ord(char) == 127 for char in description)):
            raise ValueError(f"Approval needs a unique ID, existing album, description and clear privacy: {key}")
        taken.add(key)
        row = rows[key]
        name = key.removeprefix("photo-") + ".webp"
        outputs = row["outputs"]
        approved.append({"id": key, "src": "assets/photos/" + name, "thumb": "assets/thumbs/" + name,
                         "width": outputs["photos"]["size"][0], "height": outputs["photos"]["size"][1],
                         "thumbWidth": outputs["thumbs"]["size"][0], "thumbHeight": outputs["thumbs"]["size"][1],
                         "alt": description, "albumIds": [album]})
        entries.append({"id": key, "sourceSHA256": row["sourceSHA256"], "pixelSHA256": row["pixelSHA256"],
                        "outputs": outputs})
    if not approved:
        raise ValueError("No explicitly approved photographs.")
    return approved, entries


def plan(docs, workspace, batch):
    receipt = batch / "receipt.json"
    if receipt.exists():
        raise ValueError("Batch already executed. See receipt.json.")
    source = read(batch / "inventory.json")
    index = docs / "data/photos.json"
    before = index.read_bytes()
    photos, albums = catalog(docs)
    if (hashlib.sha256(before).hexdigest() != source["baseline"]["photosSHA256"]
            or digest(docs / "data/albums.json") != source["baseline"]["albumsSHA256"]):
        raise ValueError("The catalogue changed. Prepare a new batch.")
    rows, entries = approved_rows(batch, source, photos, albums)
    taken = {entry["sourceSHA256"] for undone, entry in past_batches(workspace) if not undone}
    if any(entry["sourceSHA256"] in taken for entry in entries):
        raise ValueError("An approved original is already in a previous receipt.")
    after = encode(photos + rows)
    copies = []
    for entry in entries:
        name = entry["id"].removeprefix("photo-") + ".webp"
        for directory in ("photos", "thumbs"):
            incoming = positive_path(batch, f"{directory}/{name}")
            target = positive_path(docs, f"assets/{directory}/{name}")
            expected = entry["outputs"][directory]
            if target.exists() or digest(incoming) != expected["sha256"]:
                raise ValueError(f"Conflict or changed derivative: {name}")
            with Image.open(incoming) as image:
                image.load()
                if (image.format != "WEBP" or list(image.size) != expected["size"]
                        or getattr(image, "n_frames", 1) != 1
                        or any(key in image.info for key in ("exif", "xmp", "icc_profile"))):
                    raise ValueError(f"Unsafe derivative: {name}")
            copies.append((incoming, target))
    current = site_bytes(docs)
    added = sum(src.stat().st_size for src, _ in copies)
    planned = {"entries": entries, "undone": False, "beforeSHA256": hashlib.sha256(before).hexdigest(),
               "afterSHA256": hashlib.sha256(after).hexdigest(),
               "projectedSiteBytes": current + added + len(after) - len(before)}
    return index, before, after, copies, planned


def apply(docs, workspace, batch):
    index, before, after, copies, planned = plan(docs, workspace, batch)
    if hashlib.sha256(before).hexdigest() != digest(index):
        raise ValueError("The catalogue changed during approval.")
    backup = batch / "photos-before.json"
    receipt = batch / "receipt.json"
    atomic(backup, before)
    save(receipt, planned)
    created = []
    try:
        for incoming, target in copies:
            with target.open("xb") as file:
                created.append(target)
                file.write(incoming.read_bytes())
                file.flush()
                os.fsync(file.fileno())
        atomic(index, after)
    except Exception:
        for target in created:
            target.unlink(missing_ok=True)
        receipt.unlink()
        raise
    print(json.dumps({"applied": len(planned["entries"]), "siteBytes": planned["projectedSiteBytes"]}, indent=2))


def undo(docs, batch):
    log = batch / "receipt.json"
    receipt = read(log)
    if receipt.get("undone"):
        raise ValueError("The batch was already undone.")
    index = docs / "data/photos.json"
    backup = batch / "photos-before.json"
    current = digest(index)
    if current not in (receipt["beforeSHA256"], receipt["afterSHA256"]) or digest(backup) != receipt["beforeSHA256"]:
        raise ValueError("Current catalogue or its backup differs. Undo refused.")
    remove = []
    for entry in receipt["entries"]:
        if not ID.fullmatch(entry["id"]):
            raise ValueError("Invalid receipt ID.")
        name = entry["id"].removeprefix("photo-") + ".webp"
        for directory in ("photos", "thumbs"):
            target = positive_path(docs, f"assets/{directory}/{name}")
            if target.exists():
                if digest(target) != entry["outputs"][directory]["sha256"]:
                    raise ValueError(f"New image was edited: {name}. Undo refused.")
                remove.append(target)
    if current == receipt["afterSHA256"]:
        atomic(index, backup.read_bytes())
    for target in remove:
        target.unlink()
    receipt["undone"] = True
    save(log, receipt)
    print(json.dumps({"undone": len(receipt["entries"])}))


def main(argv=None):
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--repo", type=Path, default=Path.cwd(), help="local website checkout")
    cli.add_argument("--workspace", type=Path, required=True, help="private intake workspace outside Git")
    sub = cli.add_subparsers(dest="action", required=True)
    stage = sub.add_parser("prepare")
    stage.add_argument("--source", type=Path, required=True)
    stage.add_argument("--album", required=True, help="existing album ID")
    stage.add_argument("--known", type=Path, action="append", default=[], help="archive CSV with sha256; repeatable")
    sub.add_parser("check", help="verify approved items and report size without writing to the site")
    for action in ("apply", "undo"):
        command = sub.add_parser(action)
        command.add_argument("--confirm", action="store_true", help="explicit owner confirmation")
    for cmd in sub.choices.values():
        cmd.add_argument("--batch", required=True, help="intake folder name")
    args = cli.parse_args(argv)
    repo = args.repo.resolve()
    docs = (repo / "docs").resolve(strict=True)
    workspace = args.workspace.resolve()
    if not docs.is_relative_to(repo) or workspace.is_relative_to(repo) or repo.is_relative_to(workspace):
        raise ValueError("Keep the intake workspace separate from the website checkout.")
    if not BATCH_NAME.fullmatch(args.batch):
        raise ValueError("Batch name must be 1–63 ASCII letters, digits, hyphens or underscores.")
    batch = positive_path(workspace, args.batch)
    if args.action == "prepare":
        workspace.mkdir(parents=True, exist_ok=True)
        prepare(args, docs, workspace, batch)
    elif args.action == "check":
        _, _, _, _, planned = plan(docs, workspace, batch)
        print(json.dumps({"approved": len(planned["entries"]), "siteBytes": planned["projectedSiteBytes"]}, indent=2))
    else:
        if not args.confirm:
            raise ValueError("This operation requires explicit --confirm.")
        with lock(repo):
            if args.action == "apply":
                apply(docs, workspace, batch)
            else:
                undo(docs, batch)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError) as exc:
        print(f"Intake stopped: {exc}", file=sys.stderr)
        sys.exit(1)
