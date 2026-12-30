import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:noida_bus_tracker/mobile_config.dart';

void main() {
  const root = 'https://config.invalid/mobile.json';
  const mirror = 'https://recovery.invalid/mobile.json';
  final template = File('test/fixtures/mobile-config.json').readAsStringSync();
  late Map<String, dynamic> data;
  late ConfigSource source;
  final visits = <String>[];
  final responses = <String, http.Response>{};
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    config.value = MobileConfig.offline();
    data = jsonDecode(template);
    data['mirrors'] = [mirror];
    responses.clear();
    visits.clear();
    source = ConfigSource(
      root,
      makeClient: () => MockClient((r) async {
        final url = r.url.toString();
        visits.add(url);
        return responses[url] ?? http.Response('', 503);
      }),
    );
  });
  tearDown(() => config.value = MobileConfig.offline());
  test('release manifest parses with all current keys', () {
    final parsed = MobileConfig.parse(template);
    expect(parsed.revision, greaterThan(0));
    expect(parsed.link('weather').queryParameters['current'], isNotEmpty);
    expect(parsed.url('tiles'), contains('{y}'));
  });
  test(
    'cached mirror takes over, changed API paths, no rollback, recovery after restart',
    () async {
      responses[root] = http.Response(jsonEncode(data), 200);
      await source.refresh();
      expect(visits, [root]);
      final revision = cfg.revision;
      final old = responses[root]!;
      data['revision'] = revision + 1;
      data['urls']['buses'] = 'https://new.invalid/custom/tracker/v3/live';
      responses[root] = http.Response('', 503);
      responses[mirror] = http.Response(jsonEncode(data), 200);
      await source.refresh();
      expect(visits, [root, root, mirror]);
      expect(cfg.link('buses').host, 'new.invalid');
      responses[root] = old;
      responses[mirror] = http.Response('bad', 200);
      await source.refresh();
      expect(cfg.revision, revision + 1);
      config.value = MobileConfig.offline();
      await source.restore();
      expect(cfg.link('buses').path, '/custom/tracker/v3/live');
    },
  );
  test(
    'reject untrusted mirrors, incomplete manifests, oversized documents and redirects',
    () async {
      responses[root] = http.Response(
        jsonEncode({
          ...data,
          'mirrors': ['http://bad.invalid'],
        }),
        200,
      );
      await source.refresh();
      responses[root] = http.Response(jsonEncode({...data, 'urls': {}}), 200);
      await source.refresh();
      responses[root] = http.Response(' ' * 131073, 200);
      await source.refresh();
      responses[root] = http.Response(
        jsonEncode(data),
        302,
        headers: {'Location': mirror},
      );
      await source.refresh();
      expect(cfg.revision, 0);
      expect(visits.every((v) => v == root), true);
    },
  );
  test(
    'maintenance has an absolute expiration and requires a complete policy',
    () {
      final end = DateTime.utc(2030, 5, 1);
      data['maintenance'] = <String,dynamic>{
        'enabled': true,
        'expires_at': end.millisecondsSinceEpoch,
        'message': 'Service window',
      };
      final policy = MobileConfig.parse(jsonEncode(data));
      expect(
        policy.maintenanceAt(
          end.subtract(const Duration(seconds: 1)),
        )!['message'],
        'Service window',
      );
      expect(policy.maintenanceAt(end), isNull);
      data['maintenance']['expires_at'] = null;
      expect(() => MobileConfig.parse(jsonEncode(data)), throwsFormatException);
    },
  );
}
