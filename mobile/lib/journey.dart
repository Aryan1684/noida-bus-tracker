import 'secure_http.dart' as network;
import 'package:package_info_plus/package_info_plus.dart';
import 'dart:convert';
import 'dart:math' as math;
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'route_catalogue.dart';
import 'mobile_config.dart';

typedef Bus = Map<String, dynamic>;
double? number(dynamic v) {
  final n = double.tryParse('$v');
  return n != null && n.isFinite ? n : null;
}

int? gpsAge(Map bus, [int? now]) {
  final fix = number(bus['gps_fix_time']);
  final age = number(bus['gps_age_seconds']);
  if (fix == null) return null;
  final elapsed =
      (now ?? DateTime.now().millisecondsSinceEpoch ~/ 1000) - fix.floor();
  if (elapsed < -5 || (age != null && age < 0)) return null;
  return math.max(elapsed, age?.ceil() ?? 0);
}

bool live(Map bus, [int? now]) =>
    (gpsAge(bus, now) ?? 999) < 120 &&
    ![
      'is_stale',
      'data_stale',
      'snapshot_stale',
      'gps_anomaly',
      'offline',
    ].any((k) => bus[k] == true) &&
    bus['vehicle_status'] != 'no_signal' &&
    !['stale', 'unknown'].contains(bus['gps_freshness']);

String platform(String name) => name
    .replaceFirst(RegExp(r' — (UP|DOWN)$'), '')
    .replaceFirst(RegExp(r' \((R1|Expressway|Phase 2|[^()]+ route)\)$'), '');
LatLng? coords(Map p) {
  final lat = number(p['latitude']), lon = number(p['longitude']);
  return lat == null || lon == null || lat.abs() > 90 || lon.abs() > 180
      ? null
      : LatLng(lat, lon);
}

typedef Snap = ({double km, double offset, double bearing});

class Line {
  final String id;
  final int direction;
  final List<LatLng> path, points;
  final List<String> names;
  final List<double> lengths = [0];
  late final List<double> stops;
  Line(this.id, this.direction, this.path, this.names, this.points) {
    for (int i = 1; i < path.length; i++) {
      final dx = (path[i].longitude - path[i - 1].longitude) * 98,
          dy = (path[i].latitude - path[i - 1].latitude) * 111;
      lengths.add(lengths.last + math.sqrt(dx * dx + dy * dy));
    }
    stops = points.map((p) => snap(p).km).toList();
  }
  Snap snap(LatLng pos) {
    double km = 0, best = double.infinity, bearing = 0;
    for (int i = 1; i < path.length; i++) {
      final a = path[i - 1], b = path[i], len = lengths[i] - lengths[i - 1];
      if (len == 0) continue;
      final x = (pos.longitude - a.longitude) * 98,
          y = (pos.latitude - a.latitude) * 111;
      final dx = (b.longitude - a.longitude) * 98,
          dy = (b.latitude - a.latitude) * 111;
      final f = ((x * dx + y * dy) / (len * len)).clamp(0.0, 1.0);
      final error = (x - f * dx) * (x - f * dx) + (y - f * dy) * (y - f * dy);
      if (error < best) {
        best = error;
        km = lengths[i - 1] + f * len;
        bearing = math.atan2(dx, dy) * 180 / math.pi;
      }
    }
    return (km: km, offset: math.sqrt(best), bearing: bearing);
  }

  bool serves(String from, String to) {
    final a = names.indexOf(from), b = names.indexOf(to);
    return a >= 0 && b > a && stops[b] > stops[a];
  }
}

List<Line> linesFrom(String json) {
  final data = jsonDecode(json), lines = <Line>[];
  LatLng point(dynamic a) => LatLng(a[1].toDouble(), a[0].toDouble());
  for (final r in data['routes']) {
    if (r['aliasOf'] != null || r['directions'] == null) continue;
    for (int i = 0; i < r['directions'].length; i++) {
      final names = List<String>.from(r['directions'][i]['stops']);
      if (i >= r['paths'].length ||
          r['paths'][i].length < 2 ||
          names.any((n) => data['stops'][n] == null))
        continue;
      lines.add(
        Line(
          r['id'],
          i,
          [for (final p in r['paths'][i]) point(p)],
          names.map(platform).toList(),
          [for (final n in names) point(data['stops'][n])],
        ),
      );
    }
  }
  if (lines.isEmpty) throw const FormatException('No directions');
  return lines;
}

class Arrival {
  final Line line;
  final Bus bus;
  final double remaining, progress;
  final int? minutes;
  final bool confident;
  const Arrival(
    this.line,
    this.bus,
    this.remaining,
    this.progress,
    this.minutes,
    this.confident,
  );
  bool get canAlert =>
      confident &&
      remaining > 0.05 &&
      minutes != null &&
      minutes! >= 5 &&
      minutes! <= 10;
  bool oneBefore(String to) {
    final end = line.names.indexOf(to);
    return confident &&
        end > 0 &&
        progress >= line.stops[end - 1] &&
        progress < line.stops[end] - .03;
  }
}

// Same direction-specific roads as direct-trips.mjs. Only use the continuous
// forward run from this fix. A new run must earn its own speed estimate.
Arrival? measure(Line line, Bus bus, String from, String to, int now) {
  if (!line.serves(from, to) ||
      !live(bus, now) ||
      RouteCatalogue.busRoute(bus) != line.id)
    return null;
  final path = bus['route_path_id']?.toString() ?? '';
  final sign = path.endsWith('-OUT')
      ? 0
      : path.endsWith('-RETURN')
      ? 1
      : null;
  if (sign != null && sign != line.direction) return null;
  final terminal = platform(bus['likely_destination']?.toString() ?? '');
  final end = line.names.indexOf(terminal);
  if (end >= 0 && end < line.names.indexOf(to)) return null;
  final point = coords(bus);
  if (point == null) return null;
  final here = line.snap(point);
  if (here.offset > .25 || here.km >= line.stops[line.names.indexOf(to)])
    return null;
  final heading = number(bus['gps_heading'] ?? bus['heading']);
  final aligned =
      heading != null &&
      heading >= 0 &&
      heading <= 360 &&
      ((heading - here.bearing + 180) % 360 - 180).abs() < 75;
  if (heading != null && !aligned) return null;
  final fix = number(bus['gps_fix_time'])!;
  final trail = (bus['speed_history'] as List? ?? []).whereType<Map>().where((
    p,
  ) {
    final t = number(p['time']);
    return t != null && t >= now - 2700 && t < fix && coords(p) != null;
  }).toList()..sort((a, b) => number(b['time'])!.compareTo(number(a['time'])!));
  double lastTime = fix, lastKm = here.km, km = 0, elapsed = 0;
  int count = 0;
  bool recent = false;
  for (final sample in trail) {
    final t = number(sample['time'])!, dt = lastTime - t;
    if (dt < 10) continue;
    if (dt > 300) break;
    final prev = line.snap(coords(sample)!);
    if (prev.offset > .25 || (lastKm - prev.km).abs() > dt * 95 / 3600 + .08)
      break;
    if (prev.km > lastKm + .08) break;
    lastKm = prev.km;
    lastTime = t;
    elapsed = fix - t;
    km = here.km - lastKm;
    count++;
    if (km > .12 && elapsed <= 300) recent = true;
    if (elapsed >= 600 && km > 1) break;
  }
  if (!recent || km < .12 || elapsed <= 0) return null;
  final left = line.stops[line.names.indexOf(from)] - here.km;
  final speed = km * 3600 / elapsed;
  final moving =
      (bus['movement_status'] ?? bus['vehicle_status']) == 'moving' &&
      (number(bus['speed']) ?? 0) >= 2;
  final eta = moving && left > .05 && speed >= 3 && speed <= 90
      ? (left / speed * 60 - gpsAge(bus, now)! / 60).ceil()
      : null;
  final reliable =
      aligned &&
      sign != null &&
      count >= 2 &&
      km >= .2 &&
      moving &&
      [
        'medium',
        'high',
      ].contains(bus['route_confidence']?.toString().toLowerCase()) &&
      bus['enrichment_status'] == 'complete' &&
      [
        'medium',
        'high',
      ].contains(bus['destination_confidence']?.toString().toLowerCase()) &&
      bus['gps_route_anomaly'] != true &&
      bus['possible_diversion'] != true &&
      !['early_gps', 'stationary_gps'].contains(bus['route_source']);
  return Arrival(
    line,
    bus,
    left,
    here.km,
    eta != null && eta > 0 ? eta : null,
    reliable,
  );
}

typedef TripQuery = ({
  List<Line> lines,
  String from,
  String to,
  List<int> body,
});
List<Arrival> matchTrip(TripQuery query) {
  final data = jsonDecode(utf8.decode(query.body));
  if (data['feed_state'] != 'available')
    throw const FormatException('GPS unavailable');
  final results = <Arrival>[];
  final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
  for (final bus in (data['buses'] as List).whereType<Bus>()) {
    if (bus['bus_id'] == null) continue;
    final matches = <Arrival>[];
    for (final line in query.lines) {
      final arrival = measure(line, bus, query.from, query.to, now);
      if (arrival != null) matches.add(arrival);
    }
    if (matches.length == 1) results.add(matches.single);
  }
  results.sort((a, b) => (a.minutes ?? 999).compareTo(b.minutes ?? 999));
  return results;
}

Future<List<Arrival>> arrivals(
  List<Line> lines,
  String from,
  String to, {
  http.Client? client,
  Duration timeout = const Duration(seconds: 15),
}) async {
  final response = await network.get(
    cfg.link('buses'),
    client: client,
    timeout: timeout,
    headers: client != null
        ? null
        : {
            'X-App-Version': (await PackageInfo.fromPlatform()).version,
            'X-App-Platform': 'android',
          },
  );
  if (response.statusCode != 200)
    throw const FormatException('Service unavailable');
  return compute(matchTrip, (
    lines: lines,
    from: from,
    to: to,
    body: response.bodyBytes,
  ));
}

/// A single noisy fix or a parked vehicle is not evidence of a diversion.
bool possibleDiversion(List<Line> lines, Map b, int now) {
  final id = RouteCatalogue.busRoute(b);
  if (id == null ||
      !live(b, now) ||
      coords(b) == null ||
      b['movement_status'] != 'moving' ||
      b['speed_history'] is! List)
    return false;
  final candidates = lines.where((l) => l.id == id).toList();
  if (candidates.isEmpty) return false;
  final fix = number(b['gps_fix_time'])!;
  final fixes = (b['speed_history'] as List).whereType<Map>().where((p) {
    final time = number(p['time']);
    return time != null && time >= fix - 360 && time < fix && coords(p) != null;
  }).toList()..sort((a, b) => number(b['time'])!.compareTo(number(a['time'])!));
  final points = [b, ...fixes.take(2)];
  if (points.length < 3 ||
      fix - number(points.last['time'])! < 60 ||
      points[1]['time'] == points[2]['time'])
    return false;
  return points.every(
    (p) => candidates.every((l) => l.snap(coords(p)!).offset > .4),
  );
}

typedef NearbyPayload = ({
  List<Line> lines,
  List<int> bytes,
  bool checkDiversion,
});
Map decodeNearby(NearbyPayload input) {
  final data = jsonDecode(utf8.decode(input.bytes));
  if (input.checkDiversion) {
    final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
    for (final bus in data['buses'] as List) {
      bus['possible_diversion'] = possibleDiversion(input.lines, bus, now);
    }
  }
  return data;
}
