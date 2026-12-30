"""Edit the public manifest locally. This utility never uploads, builds or deploys."""
import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

DOCUMENT = Path(__file__).resolve().parents[1] / "Backend" / "mobile-config.json"


def validate_url(value):
    parsed = urlsplit(value)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.fragment or "\\" in value
            or any(c.isspace() for c in value) or len(value) > 2048):
        raise ValueError("Use a public HTTPS URL without credentials or fragments")
    return value


def update(data, args):
    urls = data["urls"]
    failover = data.setdefault("failover", {})
    # Preserve custom paths. Prefix replacement covers every matching link and mirror.
    for old, new in args.move:
        old, new = validate_url(old.rstrip("/")), validate_url(new.rstrip("/"))
        def move(value):
            return new + value[len(old):] if value == old or value.startswith(old + "/") else value
        if not any(move(v) != v for v in [*urls.values(), *failover.values(), *data["mirrors"]]):
            raise ValueError("No matching address prefix")
        failover.update({k: move(v) for k,v in failover.items()})
        urls.update({name: move(v) for name, v in urls.items()})
        data["mirrors"] = [move(v) for v in data["mirrors"]]
    for key, value in args.failover:
        if key not in {"buses", "nearby", "search", "maintenance", "version"}:
            raise ValueError("Failover is restricted to idempotent reads")
        failover[key] = validate_url(value)
    for key, value in args.url:
        if key not in urls:
            raise ValueError("Unknown URL key")
        urls[key] = validate_url(value)
    if args.mirror is not None:
        data["mirrors"] = list(dict.fromkeys(map(validate_url, args.mirror)))
    if args.clear_mirrors:
        data["mirrors"] = []
    if len(data["mirrors"]) > 2:
        raise ValueError("At most two recovery mirrors")
    if args.maintenance == "on":
        if not args.until or not args.message or len(args.message) > 500:
            raise ValueError("Specify --message and --until with a time zone")
        end = datetime.fromisoformat(args.until.replace("Z", "+00:00"))
        if end.tzinfo is None or end <= datetime.now(timezone.utc):
            raise ValueError("Maintenance expiry must be in the future and include a time zone")
        data["maintenance"] = dict(enabled=True, message=args.message, expires_at=int(end.timestamp()*1000))
    elif args.maintenance == "off":
        data["maintenance"] = dict(enabled=False, message="", expires_at=None)
    for value in failover.values():
        if urlsplit(validate_url(value)).query:
            raise ValueError("Backup paths must have no query parameters")
    for url in urls.values():
        validate_url(url)
    if urlsplit(urls["fleetOrigin"]).path or urlsplit(urls["fleetOrigin"]).query:
        raise ValueError("fleetOrigin must be an origin. Use --url for custom fleet paths")
    if not all(token in urls["tiles"] for token in ("{x}", "{y}", "{z}")):
        raise ValueError("Missing tile coordinates")
    data["revision"] += 1
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", type=Path, default=DOCUMENT)
    parser.add_argument("--move", nargs=2, action="append", default=[], metavar=("OLD", "NEW"))
    parser.add_argument("--failover", nargs=2, action="append", default=[], metavar=("KEY", "URL"))
    parser.add_argument("--url", nargs=2, action="append", default=[], metavar=("KEY", "URL"))
    parser.add_argument("--mirror", action="append")
    parser.add_argument("--clear-mirrors", action="store_true")
    parser.add_argument("--maintenance", choices=["on", "off"])
    parser.add_argument("--message")
    parser.add_argument("--until")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    data = update(json.loads(args.file.read_text(encoding="utf-8")), args)
    output = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    if args.dry_run:
        print(output)
    else:
        temp = args.file.with_suffix(".json.tmp")
        temp.write_text(output, encoding="utf-8")
        temp.replace(args.file)


if __name__ == "__main__":
    main()
