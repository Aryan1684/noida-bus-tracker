"""Smoke-test two signed APKs on a disposable, offline Actions emulator."""
import re
import subprocess
import time
import xml.etree.ElementTree as ET

PACKAGE = "com.noidabus.noida_bus_tracker"
DIRECT = "frontend/downloads/noida-bus-tracker-install.apk"
STORE = "candidate/noida-bus-tracker-govin-2.1.17-37.apk"


def adb(*args, timeout=35):
    return subprocess.check_output(["adb", *args], text=True, timeout=timeout).strip()


def install(file, code):
    result = adb("install", "-r", file, timeout=120)
    assert "Success" in result, result
    info = adb("shell", "dumpsys", "package", PACKAGE)
    assert f"versionCode={code} " in info and "versionName=2.1.17" in info
    print(f"Installed 2.1.17 build {code}")
    adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
    time.sleep(7)


def find(label, tap=False):
    end = time.monotonic() + 65
    visible = []
    while time.monotonic() < end:
        time.sleep(2)
        try:
            adb("shell", "uiautomator", "dump", "/sdcard/govin.xml")
            root = ET.fromstring(adb("exec-out", "cat", "/sdcard/govin.xml"))
        except (subprocess.SubprocessError, ET.ParseError):
            continue
        visible = []
        for node in root.iter("node"):
            value = node.get("content-desc", "") or node.get("text", "")
            if not value:
                continue
            visible.append(value[:100])
            if label.lower() not in value.lower():
                continue
            print("Found", label)
            if tap:
                x, y, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
                adb("shell", "input", "tap", str((x + right) // 2), str((y + bottom) // 2))
            return
    raise AssertionError(f"Missing {label}, last visible controls {visible[:20]}")


if __name__ == "__main__":
    assert adb("shell", "getprop", "ro.kernel.qemu") == "1"
    assert adb("shell", "settings", "get", "global", "airplane_mode_on") == "1"
    install(DIRECT, 36)
    find("Agree and continue", tap=True)
    find("show this again", tap=True)
    find("Got it", tap=True)
    find("Find buses near you")
    adb("shell", "am", "force-stop", PACKAGE)
    install(STORE, 37)
    find("Find buses near you")
    find("Electric Fleet Map")
    find("Routes", tap=True)
    find("Routes & stops")
    find("listed locations")
    print("Opened the bundled route catalogue without a data connection")
    print("Upgrade preserved usage acknowledgement and dismissed GPS notice")
    assert "Success" in adb("shell", "pm", "clear", PACKAGE)
    adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
    find("Independent community tracker")
    find("Read privacy notice")
    find("Agree and continue", tap=True)
    find("Got it", tap=True)
    find("Find buses near you")
    print("Gov.in first launch reached the tracker without location access")
