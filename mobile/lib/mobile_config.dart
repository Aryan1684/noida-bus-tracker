import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

const bootstrap = String.fromEnvironment('CONFIG_URL');
final config = ValueNotifier(MobileConfig.offline());
MobileConfig get cfg => config.value;

bool secure(Object? raw) {
  if (raw is! String || raw.length > 2048 || raw.contains(RegExp(r'[\s\\]')))
    return false;
  final uri = Uri.tryParse(raw);
  return uri != null &&
      uri.scheme == 'https' &&
      uri.host.isNotEmpty &&
      uri.userInfo.isEmpty &&
      !uri.hasFragment &&
      !uri.authority.contains('@');
}

/// Store minimums must refer to a published listing for this distribution.
class StorePolicy {
  static const hosts = {
    'phonepe': {
      'phonepeappstore.com',
      'www.phonepeappstore.com',
      'indusappstore.com',
      'www.indusappstore.com',
      'app.indusappstore.com',
    },
    'govin': {'apps.gov.in', 'apps.mgov.gov.in'},
    'play': {'play.google.com'},
  };
  final Uri listing;
  final String minimum, published;
  final bool announce;
  StorePolicy._(this.listing, this.minimum, this.published, this.announce);
  static StorePolicy? parse(String channel, Object? data) {
    if (data is! Map || !secure(data['listing_url'])) return null;
    final link = Uri.parse(data['listing_url']);
    if (hosts[channel]?.contains(link.host) != true ||
        link.port != 443 ||
        (link.pathSegments.every((v) => v.isEmpty) && link.query.isEmpty) ||
        link.pathSegments.any((s) => s.toLowerCase().endsWith('.apk')))
      return null;
    final min = data['minimum_version'], published = data['published_version'];
    final pattern = RegExp(
      r'^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$',
    );
    if (min is! String ||
        published is! String ||
        !pattern.hasMatch(min) ||
        !pattern.hasMatch(published) ||
        needsAndroidUpdate(published, min))
      return null;
    return StorePolicy._(link, min, published, data['announce'] == true);
  }
}

bool needsAndroidUpdate(String installed, String minimum) {
  final have = installed.split('.'), need = minimum.split('.');
  for (var i = 0; i < 3; i++) {
    final a = i < have.length ? int.tryParse(have[i]) ?? 0 : 0;
    final b = i < need.length ? int.tryParse(need[i]) ?? 0 : 0;
    if (a != b) return a < b;
  }
  return false;
}

class MobileConfig {
  StorePolicy? policy(String channel) =>
      StorePolicy.parse(channel, data['stores']?[channel]);
  static const defaults = {
    'nearby': 10,
    'trip': 20,
    'saver': 60,
    'status': 30,
    'maintenance': 60,
    'urgent': 10,
    'heartbeat': 180,
    'config': 1800,
    'weather': 900,
    'watch': 30,
    'fleet': 10,
    'experience': 300,
  };
  static const keys = {
    'nearby',
    'buses',
    'search',
    'version',
    'maintenance',
    'event',
    'demand',
    'area',
    'report',
    'feedback',
    'seats',
    'support.html',
    'community.html',
    'privacy.html',
    'terms.html',
    'cookies.html',
    'about.html',
    'data-sources.html',
    'accessibility.html',
    'contact.html',
    'fleet.html',
    'android-update.html',
    'catalogue',
    'experience',
    'channels',
    'download',
    'legacy',
    'tiles',
    'fleetOrigin',
    'fleetBuses',
    'fleetStatus',
    'mapConfig',
    'fleetBackup',
    'weather',
  };
  final Map<String, dynamic> data;
  MobileConfig.offline() : data = {};
  MobileConfig.parse(String text)
    : data = jsonDecode(text) as Map<String, dynamic> {
    final urls = data['urls'],
        times = data['seconds'],
        flags = data['features'];
    final stores = data['stores'] ?? {};
    if (stores is! Map ||
        stores.entries.any(
          (e) => e.value != null && StorePolicy.parse(e.key, e.value) == null,
        )) {
      throw const FormatException('Invalid store listing');
    }
    final failover = data['failover'] ?? {};
    if (failover is! Map ||
        failover.entries.any(
          (e) =>
              !reads.contains(e.key) ||
              !secure(e.value) ||
              Uri.parse(e.value).hasQuery,
        )) {
      throw const FormatException('Invalid failover settings');
    }
    final maintenance = data['maintenance'];
    final mirrors = data['mirrors'] ?? [];
    if (mirrors is! List ||
        mirrors.length > 2 ||
        !mirrors.every(secure) ||
        maintenance != null &&
            (maintenance is! Map ||
                maintenance['enabled'] is! bool ||
                maintenance['enabled'] == true &&
                    (maintenance['message'] is! String ||
                        maintenance['message'].trim().isEmpty ||
                        maintenance['message'].length > 500 ||
                        maintenance['expires_at'] is! int ||
                        maintenance['expires_at'] < 1000000000000 ||
                        maintenance['expires_at'] > 8640000000000000))) {
      throw const FormatException('Invalid recovery or maintenance settings');
    }
    if (text.length > 131072 ||
        data['schema'] != 1 ||
        data['revision'] is! int ||
        revision < 1 ||
        urls is! Map ||
        !keys.every((k) => secure(urls[k])) ||
        !urls.values.every(secure) ||
        ![
          '{x}',
          '{y}',
          '{z}',
        ].every((tag) => (urls['tiles'] as String).contains(tag)) ||
        (urls['fleetOrigin'] as String) !=
            Uri.parse(urls['fleetOrigin']).origin ||
        [
          'buses',
          'nearby',
          'search',
          'maintenance',
          'version',
          'seats',
          'fleet.html',
          'fleetBuses',
          'fleetStatus',
        ].any((k) => Uri.parse(urls[k]).hasQuery) ||
        times is! Map ||
        !defaults.keys.every(
          (k) => times[k] is int && times[k] >= 10 && times[k] <= 86400,
        ) ||
        flags is! Map ||
        flags.values.any((v) => v is! bool) ||
        data['verified'] is! Map) {
      throw const FormatException('Invalid mobile config');
    }
  }
  static const reads = {'buses', 'nearby', 'search', 'maintenance', 'version'};
  Uri? alternate(Uri request) {
    if (request.scheme != 'https') return null;
    for (final key in reads) {
      final other = data['failover']?[key];
      if (other == null || other == url(key)) continue;
      final primary = Uri.parse(url(key));
      if (request.origin == primary.origin && request.path == primary.path) {
        return Uri.parse(
          other,
        ).replace(query: request.hasQuery ? request.query : null);
      }
    }
    return null;
  }

  String downloadKey(String installed){
    final cut=data['guideBefore'];
    return cut is String && RegExp(r'^\d+\.\d+\.\d+$').hasMatch(cut) && needsAndroidUpdate(installed,cut)
      ?'android-update.html':'download';
  }
  int get revision => data['revision'] ?? 0;
  bool enabled(String feature) => data['features']?[feature] == true;
  // Empty relative URI cannot issue a request while offline.
  String url(String key) => data['urls']?[key] ?? '';
  int seconds(String key) => data['seconds']?[key] ?? defaults[key]!;
  Duration interval(String key) => Duration(seconds: seconds(key));
  Uri link(String key, [Map<String, String>? query]) =>
      Uri.parse(url(key)).replace(queryParameters: query);
  Map<String, dynamic>? maintenanceAt(DateTime now) {
    final policy = data['maintenance'];
    if (policy == null ||
        policy['enabled'] != true ||
        now.millisecondsSinceEpoch >= policy['expires_at'])
      return null;
    return policy;
  }

  static final source = ConfigSource(bootstrap);
  static Future<void> restore() => source.restore();
  static Future<void> refresh() => source.refresh();
}

/// Only the build-time root and mirrors obtained from a previously accepted
/// document can supply URLs. Do not follow redirects or accept revision rollback.
class ConfigSource {
  final String root;
  final http.Client Function() makeClient;
  ConfigSource(this.root, {this.makeClient = http.Client.new});
  String get cacheKey => 'mobileConfig1:$root';
  Future<void>? _running;

  Future<void> restore() async {
    if (!secure(root)) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(cacheKey);
      if (raw != null) {
        final saved = MobileConfig.parse(raw);
        if (saved.revision > cfg.revision) config.value = saved;
      }
    } catch (_) {}
  }

  Future<void> refresh() =>
      _running ??= _refresh().whenComplete(() => _running = null);

  Future<String> _read(http.Client client, String url) async {
    final request = http.Request('GET', Uri.parse(url))
      ..followRedirects = false;
    request.headers['Cache-Control'] = 'no-cache';
    final response = await client.send(request);
    if (response.statusCode != 200)
      throw const FormatException('Config unavailable');
    final bytes = <int>[];
    await for (final chunk in response.stream) {
      if (bytes.length + chunk.length > 131072)
        throw const FormatException('Config too large');
      bytes.addAll(chunk);
    }
    return utf8.decode(bytes);
  }

  Future<void> _refresh() async {
    if (!secure(root)) return;
    final sources = {root, ...List<String>.from(cfg.data['mirrors'] ?? [])};
    for (final url in sources) {
      final client = makeClient();
      try {
        final raw = await _read(
          client,
          url,
        ).timeout(const Duration(seconds: 6));
        final next = MobileConfig.parse(raw);
        if (next.revision < cfg.revision) continue;
        if (next.revision == cfg.revision) return;
        final prefs = await SharedPreferences.getInstance();
        await prefs.reload();
        final cached = prefs.getString(cacheKey);
        if (cached != null) {
          try {
            final previous = MobileConfig.parse(cached);
            if (previous.revision >= next.revision) {
              if (previous.revision > cfg.revision) config.value = previous;
              return;
            }
          } catch (_) {}
        }
        if (await prefs.setString(cacheKey, raw) &&
            next.revision > cfg.revision)
          config.value = next;
        return;
      } catch (_) {
        // Continue with the next trusted mirror. Bad responses cannot evict the cache.
      } finally {
        client.close();
      }
    }
  }
}
