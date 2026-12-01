"""Targeted database credential scan: current browser/APK assets and reachable Git blobs.

Print only locations and rule names, never matched values. This is not a full
secret scanner; credentials encoded or assembled dynamically may escape it.
"""
import io
import re
import subprocess
import sys
import zipfile
from pathlib import Path

URI = re.compile(rb"(?i)postgres(?:ql)?(?:\+[a-z0-9_]+)?://[^\s:/@<>\"']+:[^\s/@<>\"']+@[^\s<>\"']+")
ASSIGN = re.compile(rb"(?im)^\s*(?:export\s+)?(?:ML_|ANALYTICS_|ML_MIGRATION_SOURCE_)?DATABASE_URL\s*=\s*[^\r\n#]*")
# Explicit synthetic fixtures only. Do not whitelist arbitrary example-like passwords.
FIXTURE_URIS = {
    b"postgresql://user:example@demo.aivencloud.com:5432/db",
    b"postgresql://user:example@db.example.supabase.co/db",
    b"postgresql://postgres:tracker_ci_only@127.0.0.1:5432/postgres",
}
def findings(data):
    rules = set()
    for match in URI.finditer(data):
        value = match.group()
        # Trim punctuation from quoted test strings only.
        if value.rstrip(b"\"',);") not in FIXTURE_URIS:
            rules.add("credential-bearing-postgres-uri")
    for match in ASSIGN.finditer(data):
        value = match.group().split(b"=",1)[1].strip().strip(b"\"'")
        if value and (b"://" in value or b"password=" in value.lower()) and not any(value.startswith(v) for v in FIXTURE_URIS):
            rules.add("database-url-assignment")
    return rules

def scan_archive(data, name):
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for item in z.infolist():
                if item.is_dir():
                    continue
                if item.file_size > 200_000_000:
                    yield name, {"unscanned-large-archive-entry"}
                    continue
                result = findings(z.read(item))
                if result:
                    yield name+"!"+item.filename, result
    except (zipfile.BadZipFile, RuntimeError):
        yield name, {"invalid-archive"}

def main():
    problems = []
    historical_archive_warnings = []
    root = Path("frontend")
    for file in root.rglob("*"):
        if file.is_file():
            data=file.read_bytes()
            if file.suffix.lower()==".apk":
                problems.extend(scan_archive(data,str(file)))
            else:
                rules=findings(data)
                if rules: problems.append((str(file),rules))
    # Scan each unique reachable blob. Exclude the scanner itself (regex text) and
    # inspect APKs as archives. Git paths are only representative of the blob.
    objects=subprocess.check_output(["git","rev-list","--objects","--all"]).splitlines()
    seen=set()
    count=0
    for line in objects:
        parts=line.decode("utf-8","replace").split(" ",1)
        if len(parts)!=2: continue
        oid,name=parts
        if oid in seen or name=="scripts/scan_database_secrets.py": continue
        seen.add(oid)
        if subprocess.check_output(["git","cat-file","-t",oid]).strip()!=b"blob": continue
        data=subprocess.check_output(["git","cat-file","blob",oid])
        count+=1
        if name.lower().endswith(".apk"):
            location = "git:"+oid[:12]+":"+name
            if not zipfile.is_zipfile(io.BytesIO(data)):
                rules = findings(data)
                if rules: problems.append((location,rules))
                historical_archive_warnings.append(location)
            else:
                problems.extend(scan_archive(data,location))
        else:
            rules=findings(data)
            if rules: problems.append(("git:"+oid[:12]+":"+name,rules))
    for location,rules in problems:
        print(location+": "+", ".join(sorted(rules)))
    for location in historical_archive_warnings:
        print("WARNING: historical non-ZIP APK path; scanned raw bytes only:", location)
    print("Scanned current frontend/APK and",count,"reachable Git blobs; findings:",len(problems),"; historical non-ZIP warnings:",len(historical_archive_warnings))
    return bool(problems)
if __name__=="__main__":
    sys.exit(main())
