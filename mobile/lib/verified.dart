import 'mobile_config.dart';

Iterable<Map> verified(String feature, DateTime now) sync* {
  if (!cfg.enabled(feature)) return;
  final rows = cfg.data['verified']?[feature];
  if (rows is! List) return;
  for (final record in rows.whereType<Map>()) {
    final expiry = DateTime.tryParse('${record['until']}');
    if (secure(record['source']) &&
        record['verified'] == true &&
        expiry != null &&
        expiry.isUtc &&
        expiry.isAfter(now))
      yield record;
  }
}

String vehicleType(String id) {
  final registry=cfg.data['fleetTypes'];
  if(cfg.enabled('types')&&registry is Map){
    final kind=registry[id.toUpperCase().replaceAll(RegExp(r'[ -]'),'')];
    if(kind=='normal'||kind=='double')return kind as String;
  }
  final types = verified(
    'types',
    DateTime.now(),
  ).where((r) => r['id'] == id).map((r) => r['type']).toSet();
  return types.length == 1 && {'double', 'normal'}.contains(types.first)
      ? types.first
      : 'unknown';
}

int? leaveIn(int? eta, int? walk) {
  if (eta == null || walk == null || walk < 0 || eta <= 0) return null;
  return eta - walk;
}

Iterable<Map> legRecords(
  String key,
  String route,
  String from,
  String to,
  DateTime now,
) => verified(
  key,
  now,
).where((r) => r['route'] == route && r['from'] == from && r['to'] == to);
int? fare(String route, String from, String to, DateTime now) {
  final fares = legRecords(
    'fares',
    route,
    from,
    to,
    now,
  ).map((r) => r['inr']).whereType<int>().where((n) => n > 0).toSet();
  return fares.length == 1 ? fares.single : null;
}

DateTime? lastBus(String route, String from, String to, DateTime now) {
  final times = legRecords('lastBus', route, from, to, now)
      .map((r) => DateTime.tryParse('${r['at']}'))
      .whereType<DateTime>()
      .where(
        (d) =>
            d.isUtc &&
            !d.isBefore(now) &&
            d.difference(now) <= const Duration(minutes: 45),
      )
      .toSet();
  if (times.length != 1) return null;
  return times.single.add(const Duration(hours: 5, minutes: 30));
}
