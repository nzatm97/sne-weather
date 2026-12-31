#!/usr/bin/env python3
"""Run the reviewed local model-artifact pipeline.

The command has two safe input modes:

* ``--input`` processes a GRIB2 file or directory already approved locally.
* ``--cycle`` or ``--latest`` retrieves a small, Lower-48 subset of the public
  NOAA/NCEP GFS 0.25-degree GRIB2 product into a temporary working directory.

In both modes, the existing browser catalog is copied to a staging directory,
frames are rendered there, the staged catalog is validated, and only then is
the catalog directory swapped into place. Raw downloads never enter
``assets/model-products``. No scheduler, upload, GitHub Action, or deployment
operation is performed by this script.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


NOAA_FILTER_URL = "https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl"
NOAA_DIRECTORY_ROOT = "https://nomads.ncep.noaa.gov/pub/data/nccf/com/gfs/prod"
MODEL_BOUNDS = {
    "west": -124.848974,
    "south": 24.396308,
    "east": -66.885444,
    "north": 49.384358,
}
DEFAULT_HOURS = "0,3,6,9,12,24,48,72"
PIPELINE_VERSION = "1.1"
USER_AGENT = f"SnezWeather-local-model-pipeline/{PIPELINE_VERSION}"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="Approved local GRIB2 file or directory")
    parser.add_argument("--cycle", help="GFS cycle, for example '2026-12-30 00Z'")
    parser.add_argument("--latest", action="store_true", help="Find the newest available GFS cycle on NOMADS")
    parser.add_argument("--hours", default=DEFAULT_HOURS, help=f"Comma-separated forecast hours (default: {DEFAULT_HOURS})")
    parser.add_argument("--download-dir", type=Path, help="Keep fetched GRIB2 files in this directory instead of a temporary directory")
    parser.add_argument("--output", type=Path, default=Path("assets/model-products"), help="Browser-facing catalog root")
    parser.add_argument("--model-id", default="gfs", help="Stable model identifier")
    parser.add_argument("--model-label", default="GFS 0.25°", help="Human-readable model label")
    parser.add_argument("--with-map-context", action="store_true", help="Keep Cartopy geography baked into each PNG instead of using the MapLibre vector overlay")
    parser.add_argument("--dry-run", action="store_true", help="Print the selected cycle and download URLs without downloading or publishing")
    args = parser.parse_args()
    if not args.input and not args.cycle and not args.latest:
        parser.error("one of --input, --cycle, or --latest is required")
    if args.latest and (args.input or args.cycle):
        parser.error("--latest cannot be combined with --input or --cycle")
    if args.input and args.latest:
        parser.error("--input cannot be combined with --latest")
    return args


def parse_hours(value: str) -> list[int]:
    hours = []
    for item in value.split(","):
        item = item.strip()
        if not item:
            continue
        try:
            hour = int(item)
        except ValueError as exc:
            raise SystemExit(f"Invalid forecast hour: {item!r}") from exc
        if hour < 0 or hour > 384:
            raise SystemExit(f"Forecast hour must be between 0 and 384: {hour}")
        hours.append(hour)
    if not hours:
        raise SystemExit("At least one forecast hour is required.")
    return sorted(set(hours))


def parse_cycle(value: str) -> datetime:
    text = value.strip().upper().replace("Z", "+00:00")
    for candidate in (text, text.replace(" ", "T")):
        try:
            parsed = datetime.fromisoformat(candidate)
            parsed = parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
            parsed = parsed.astimezone(timezone.utc)
            if parsed.hour % 6 or parsed.minute or parsed.second or parsed.microsecond:
                raise ValueError("GFS cycles occur every six hours")
            return parsed
        except ValueError:
            continue
    raise SystemExit(f"Cycle must look like 'YYYY-MM-DD HHZ': {value!r}")


def cycle_label(cycle: datetime) -> str:
    return cycle.strftime("%Y-%m-%d %HZ")


def cycle_directory(cycle: datetime) -> str:
    return f"/gfs.{cycle:%Y%m%d}/{cycle:%H}/atmos"


def raw_filename(cycle: datetime, hour: int) -> str:
    return f"gfs.t{cycle:%H}z.pgrb2.0p25.f{hour:03d}.grib2"


def filter_parameters(cycle: datetime, hour: int) -> dict[str, str]:
    # These fields cover the current browser products and the first expanded
    # artifact products. The server performs the geographic subset before the
    # file reaches the local pipeline, avoiding a full ~500 MB global file.
    params = {
        "file": raw_filename(cycle, hour).removesuffix(".grib2"),
        "lev_2_m_above_ground": "on",
        "lev_10_m_above_ground": "on",
        "lev_300_mb": "on",
        "lev_500_mb": "on",
        "lev_700_mb": "on",
        "lev_850_mb": "on",
        "lev_mean_sea_level": "on",
        "lev_surface": "on",
        "var_APCP": "on",
        "var_HGT": "on",
        "var_PRMSL": "on",
        "var_RH": "on",
        "var_TMP": "on",
        "var_UGRD": "on",
        "var_VGRD": "on",
        "subregion": "",
        # NOMADS accepts longitudes in the 0–360 convention for this filter.
        "leftlon": f"{MODEL_BOUNDS['west'] % 360:.6f}",
        "rightlon": f"{MODEL_BOUNDS['east'] % 360:.6f}",
        "toplat": f"{MODEL_BOUNDS['north']:.6f}",
        "bottomlat": f"{MODEL_BOUNDS['south']:.6f}",
        "dir": cycle_directory(cycle),
    }
    return params


def filter_url(cycle: datetime, hour: int) -> str:
    return f"{NOAA_FILTER_URL}?{urlencode(filter_parameters(cycle, hour))}"


def file_prefix(path: Path, size: int = 4) -> bytes:
    try:
        with path.open("rb") as handle:
            return handle.read(size)
    except OSError:
        return b""


def request_bytes(url: str, limit: int | None = None) -> bytes:
    request = Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urlopen(request, timeout=30) as response:
            return response.read() if limit is None else response.read(limit)
    except HTTPError as exc:
        raise RuntimeError(f"NOAA request failed ({exc.code}) for {url}") from exc
    except URLError as exc:
        raise RuntimeError(f"Could not reach NOAA for {url}: {exc.reason}") from exc


def cycle_available(cycle: datetime) -> bool:
    directory_url = f"{NOAA_DIRECTORY_ROOT}/gfs.{cycle:%Y%m%d}/{cycle:%H}/atmos/"
    try:
        listing = request_bytes(directory_url, limit=2_000_000).decode("utf-8", errors="ignore")
    except RuntimeError:
        return False
    return raw_filename(cycle, 0).removesuffix(".grib2") in listing or raw_filename(cycle, 0) in listing


def latest_cycle(now: datetime | None = None) -> datetime:
    now = now or datetime.now(timezone.utc)
    candidate_hour = (now.hour // 6) * 6
    candidate = now.replace(hour=candidate_hour, minute=0, second=0, microsecond=0)
    # A cycle may be listed before every field is ready. Search backward only;
    # never guess a future cycle or silently accept a different model.
    for offset in range(0, 48, 6):
        cycle = candidate - timedelta(hours=offset)
        if cycle_available(cycle):
            return cycle
    raise SystemExit("Could not find an available GFS cycle in the last 48 hours on NOAA NOMADS.")


def download_grib(url: str, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_file() and file_prefix(destination) == b"GRIB":
        print(f"Reusing {destination.name}")
        return
    partial = destination.with_name(f".{destination.name}.part")
    request = Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urlopen(request, timeout=120) as response, partial.open("wb") as handle:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                handle.write(chunk)
            handle.flush()
            os.fsync(handle.fileno())
        if file_prefix(partial) != b"GRIB":
            with partial.open("rb") as handle:
                preview = handle.read(160).decode("utf-8", errors="replace").replace("\n", " ")
            raise RuntimeError(f"NOAA returned a non-GRIB response for {destination.name}: {preview}")
        os.replace(partial, destination)
    except HTTPError as exc:
        raise RuntimeError(f"NOAA download failed ({exc.code}) for {url}") from exc
    except URLError as exc:
        raise RuntimeError(f"Could not download from NOAA for {url}: {exc.reason}") from exc
    finally:
        if partial.exists():
            partial.unlink()


def run_checked(command: list[str]) -> None:
    print("+", " ".join(command))
    subprocess.run(command, check=True)


def stage_catalog(output: Path) -> Path:
    output.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix=f".{output.name}.staging-", dir=output.parent))
    if output.exists():
        shutil.copytree(output, stage, dirs_exist_ok=True)
    return stage


def publish_catalog(stage: Path, output: Path) -> None:
    backup = None
    try:
        if output.exists():
            backup_parent = Path(tempfile.mkdtemp(prefix=f".{output.name}.backup-", dir=output.parent))
            backup_parent.rmdir()
            backup = backup_parent
            os.replace(output, backup)
        os.replace(stage, output)
    except Exception:
        if not output.exists() and backup and backup.exists():
            os.replace(backup, output)
        raise
    finally:
        if backup and backup.exists():
            shutil.rmtree(backup)


def prune_unreferenced_run_directories(root: Path) -> None:
    """Keep staged frame directories in lockstep with the validated manifest."""
    manifest_path = root / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    referenced = {str(run.get("id")) for run in manifest.get("runs", []) if run.get("id")}
    for path in root.iterdir():
        if path.is_dir() and not path.name.startswith(".") and path.name not in referenced:
            shutil.rmtree(path)


def process_catalog(
    input_path: Path,
    output: Path,
    args: argparse.Namespace,
    cycle: datetime | None,
    expected_hours: list[int] | None = None,
) -> None:
    stage = stage_catalog(output)
    builder = Path(__file__).with_name("build_scientific_products.py")
    validator = Path(__file__).with_name("validate_scientific_products.py")
    cycle_text = cycle_label(cycle) if cycle else ""
    try:
        command = [
            sys.executable, str(builder),
            "--input", str(input_path),
            "--output", str(stage),
            "--model-id", args.model_id,
            "--model-label", args.model_label,
        ]
        if not args.with_map_context:
            command.append("--scientific-only")
        if cycle_text:
            command.extend(["--cycle", cycle_text])
        run_checked(command)
        validate_promoted_run(stage, args.model_id, cycle, expected_hours)
        prune_unreferenced_run_directories(stage)
        run_checked([sys.executable, str(validator), "--root", str(stage)])
        publish_catalog(stage, output)
    finally:
        if stage.exists():
            shutil.rmtree(stage)


def main() -> int:
    args = parse_args()
    hours = parse_hours(args.hours)
    cycle = None
    if args.cycle:
        cycle = parse_cycle(args.cycle)
    elif args.latest:
        cycle = latest_cycle()

    if args.input:
        if not args.input.exists():
            raise SystemExit(f"Input does not exist: {args.input}")
        if args.dry_run:
            print(f"Local input: {args.input.resolve()}")
            print(f"Output catalog: {args.output.resolve()}")
            return 0
        process_catalog(args.input.resolve(), args.output.resolve(), args, cycle)
        print(f"Published validated model catalog to {args.output.resolve()}")
        return 0

    assert cycle is not None
    urls = [(hour, filter_url(cycle, hour)) for hour in hours]
    print(f"Selected GFS cycle: {cycle_label(cycle)}")
    for hour, url in urls:
        print(f"+{hour:03d}h {url}")
    if args.dry_run:
        return 0

    temporary_download_dir = None
    if args.download_dir:
        download_root = args.download_dir.resolve()
    else:
        temporary_download_dir = Path(tempfile.mkdtemp(prefix="snezweather-gfs-"))
        download_root = temporary_download_dir
    try:
        input_dir = download_root / f"gfs-{cycle:%Y%m%d-%H}z"
        for hour, url in urls:
            download_grib(url, input_dir / raw_filename(cycle, hour))
        process_catalog(input_dir, args.output.resolve(), args, cycle, expected_hours=hours)
        print(f"Published validated model catalog to {args.output.resolve()}")
    finally:
        if temporary_download_dir and temporary_download_dir.exists():
            shutil.rmtree(temporary_download_dir)
    return 0


def validate_promoted_run(root: Path, model_id: str, cycle: datetime | None, expected_hours: list[int] | None) -> None:
    """Apply pipeline-specific checks before the generic catalog validator.

    The generic validator checks every retained run. These checks focus on the
    run just built so a partial NOAA download cannot replace a healthy catalog
    while still allowing older reviewed runs to remain available.
    """
    manifest_path = root / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"Staged catalog manifest could not be read: {exc}") from exc

    expected_run_id = f"{model_id}-{cycle:%Y-%m-%d-%Hz}" if cycle else f"{model_id}-local-run"
    run = next((item for item in manifest.get("runs", []) if item.get("id") == expected_run_id), None)
    if run is None and cycle:
        run = next(
            (
                item for item in manifest.get("runs", [])
                if item.get("modelId") == model_id and item.get("issueTime") == cycle.isoformat()
            ),
            None,
        )
    if not run:
        raise RuntimeError(f"Staged catalog did not contain the newly built run {expected_run_id!r}.")
    products = run.get("products") or []
    if not products:
        raise RuntimeError(f"Staged run {expected_run_id} did not publish any products.")

    if expected_hours is None:
        return
    expected = set(expected_hours)
    for product in products:
        actual = {int(frame.get("forecastHour")) for frame in product.get("frames", [])}
        missing = sorted(expected - actual)
        if missing:
            raise RuntimeError(
                f"Staged run {expected_run_id}/{product.get('id', 'unknown')} is missing requested forecast hours: "
                + ", ".join(f"+{hour:03d}h" for hour in missing)
            )


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except subprocess.CalledProcessError as exc:
        raise SystemExit(exc.returncode or 1) from exc
