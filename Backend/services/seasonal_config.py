"""Validated public seasonal config; no executable content."""
import json
import re
from datetime import datetime, timedelta
from pathlib import Path
DEFAULT=json.loads(Path(__file__).with_name("seasonal_defaults.json").read_text(encoding="utf-8"))
LIMITS={"title":55,"greeting":80,"description":180,"sleep_title":65,"sleep_message":220}
def validate_events(events):
    if not isinstance(events,list) or len(events)>30:
        raise ValueError("Use at most 30 events")
    result, ids, ranges=[],set(),[]
    for i,event in enumerate(events,1):
        def fail(message):
            raise ValueError(f"Event {i}: {message}")
        if not isinstance(event,dict):
            fail("invalid event")
        eid=event.get("id")
        if not isinstance(eid,str) or not re.fullmatch(r"[a-z0-9-]{1,48}",eid) or eid in ids:
            fail("use a unique lowercase ID")
        ids.add(eid)
        item={"id":eid}
        for key,limit in LIMITS.items():
            value=event.get(key,"")
            if not isinstance(value,str) or len(value)>limit or (key=="title" and not value.strip()):
                fail(f"invalid {key} (maximum {limit} characters)")
            item[key]=value.strip()
        dates=[]
        for key in ("start","end"):
            value=event.get(key)
            if not isinstance(value,str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})",value):
                fail("dates must include timezone")
            try:
                dates.append(datetime.fromisoformat(value.replace("Z","+00:00")))
            except ValueError:
                fail("invalid date")
            item[key]=value
        start,end=dates
        if end<=start or end-start>timedelta(days=60):
            fail("end must follow start, within 60 days")
        if any(start<b and end>a for a,b in ranges):
            fail("events may not overlap")
        ranges.append((start,end))
        for key in ("color","accent"):
            value=event.get(key)
            if not isinstance(value,str) or not re.fullmatch(r"#[0-9a-fA-F]{6}",value):
                fail("invalid colour")
            item[key]=value.upper()
        effect=event.get("effect")
        if not isinstance(effect,str) or effect not in {"snow","confetti","glow","none"}:
            fail("unsupported effect")
        item["effect"]=effect
        result.append(item)
    if len(json.dumps(result,ensure_ascii=False).encode("utf-8"))>30000:
        raise ValueError("Configuration too large")
    return result
def experience(events=None):
    return {"schema":1,"events":validate_events(DEFAULT["events"] if events is None else events),"slots":DEFAULT["slots"]}
