---
version: alpha
name: Noida Bus Tracker
colors:
  primary: "#00675D"
  on-primary: "#FFFFFF"
  surface: "#FFFFFF"
  on-surface: "#152E34"
  background: "#EFF5F3"
  station: "#102E37"
  accent: "#F7BB46"
  error: "#C53B32"
typography:
  body:
    fontFamily: Inter
    fontWeight: 400
    lineHeight: 1.45
---

## Overview

A rider should be able to choose a starting point, see the nearest useful bus and judge the age of its position at a glance.

## Colors

Use light navigation, indigo lettering and green actions on the main tracker. Frame the illustrated towers above the metro and street. Use a separate layer for the vehicles and stop so they stay aligned as the light changes. Keep the default phone card near 200px tall at normal text sizes. Allow it to grow for long conditions or larger text. Keep the starting point search in the first screen. Keep the weather copy clear of both vehicles. Fleet navigation uses a dark station sign. Reserve route colors for the map and its keys. Keep existing dark, seasonal and Android palette overrides. Pair status colors with text or distinct symbols. Verify route lines against both map styles.

## Typography

Use Inter with system fallbacks on the web. Reserve italic serif lettering for the Noida title in the illustrated panorama. Keep registration numbers, distances, units and update ages legible at large text sizes. Allow long stop names to wrap.

## Layout

Keep location, radius and search together. Show starting points from the local place catalogue before a search. Offer the Android download dialog only on request. Keep the GPS delay and estimate notice beside the map. Prioritize the map and nearby results over downloads or contribution prompts. On phones, keep map controls clear of bottom sheets and attribution. Aim for 48px touch targets on the web and 48dp on Android.

## Motion & Micro-interaction

Keep city illustrations separate from weather data. Switch automatically between dawn, day, sunset and night in both card sizes using Noida sunrise and sunset times. Fall back to India Standard Time when forecasts are unavailable. Omit manual time selectors. Keep the current estimate, source, timestamp and weather effects visible there. Label simulated conditions explicitly. Escape or the close button restores the weather card. Load the selected painting at the appropriate size, keep the vector fallback until it loads and redraw only on size or lighting changes. Respect reduced motion for every scene transition.

Align the bus’s front door with the stop sign at every width. Keep the shelter name visible above the parked bus. The doors open only after the bus stops and close before it leaves. Both vehicles should clear the frame before looping. Under reduced motion, park both in view and keep the weather readings legible.

Use gliding birds in fair daylight and occasional shooting stars in clear night skies. Keep the New Year lights and fireworks inside the city scene. The seasonal switch must never turn off weather. Pause sky animation offscreen and respect reduced motion.

Keep direction arrows visible during refresh. Respect reduced motion during zoom and follow transitions. Retain the selected bus and map position when new data arrives.

## Components

Show GPS age beside each bus. Distinguish a forecast from a measured position. Preserve the last known timestamp during outages. Show different messages for no nearby buses, denied location, stale data and overnight service pauses. Offer manual place search when location is unavailable.

## Do's and Don'ts

Preserve safety labels, attribution and consent text. Never infer live service from cached coordinates. Check shared roads, both travel directions, slow data, night mode and narrow screens against the list view.
