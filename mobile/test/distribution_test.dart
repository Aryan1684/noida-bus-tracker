import 'dart:convert';
import 'dart:io';
import 'package:flutter/services.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:noida_bus_tracker/mobile_config.dart';
import 'package:noida_bus_tracker/update_gate.dart';
import 'package:noida_bus_tracker/secure_http.dart' as network;
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  final template = File('test/fixtures/mobile-config.json').readAsStringSync();
  const listings = {
    'phonepe': 'https://www.indusappstore.com/test/example',
    'govin': 'https://apps.gov.in/test/example',
  };
  Map<String, dynamic> policy(String store) => {
    'listing_url': listings[store],
    'published_version': '2.1.19',
    'minimum_version': '2.1.19',
  };
  setUp(() {
    config.value = MobileConfig.parse(template);
  });
  tearDown(() {
    config.value = MobileConfig.offline();
  });
  test(
    'tracking fails over once and rechecks primary on the next poll',
    () async {
      final url = cfg.link('nearby', {
        'lat': '28.5',
        'lon': '77.3',
        'radius': '5',
      });
      for (final failure in [
        'timeout',
        'bad-json',
        'stale',
        'offline',
        'server',
      ]) {
        final seen = <Uri>[];
        final client = MockClient((r) async {
          seen.add(r.url);
          expect(r.headers['X-App-Version'], '2.1.18');
          expect(r.followRedirects, false);
          if (seen.length == 1) {
            if (failure == 'offline') throw const SocketException('offline');
            if (failure == 'timeout')
              await Future<void>.delayed(const Duration(milliseconds: 130));
            if (failure == 'bad-json') return http.Response('unavailable', 200);
            if (failure == 'stale')
              return http.Response('{"buses":[],"feed_state":"expired"}', 200);
            return http.Response('upstream unavailable', 502);
          }
          return http.Response('{"buses":[]}', 200);
        });
        for (var i = 0; i < 2; i++) {
          final r = await network.get(
            url,
            headers: {'X-App-Version': '2.1.18'},
            client: client,
            timeout: const Duration(milliseconds: 180),
          );
          expect(r.statusCode, 200);
        }
        expect(seen, [url, cfg.alternate(url), url]);
        expect(seen[1].query, url.query);
        expect(seen[1].host, isNot(url.host));
      }
    },
  );
  test(
    'never bypass maintenance, update, throttling, authorization or redirect responses',
    () async {
      for (final result in [
        http.Response('{"maintenance":true}', 503),
        http.Response('{"update_required":true}', 503),
        http.Response('{"detail":{"code":"traffic_busy"}}', 503),
        for (final code in [401, 403, 429, 302]) http.Response('', code),
      ]) {
        var count = 0;
        final response = await network.get(
          cfg.link('buses'),
          client: MockClient((_) async {
            count++;
            return result;
          }),
        );
        expect(count, 1);
        expect(response.statusCode, result.statusCode);
      }
      for (final key in ['report', 'feedback', 'seats', 'download', 'event']) {
        expect(cfg.alternate(cfg.link(key)), isNull);
      }
      for (final value in [
        'http://backup.invalid',
        'https://backup.invalid/?secret=1',
      ]) {
        final data = jsonDecode(template);
        data['failover']['buses'] = value;
        expect(
          () => MobileConfig.parse(jsonEncode(data)),
          throwsFormatException,
        );
      }
    },
  );

  for (final store in listings.keys) {
    test('$store accepts only a published release on the correct store', () {
      expect(cfg.policy(store), isNull);
      final good = StorePolicy.parse(store, policy(store))!;
      expect(needsAndroidUpdate('2.1.18', good.minimum), isTrue);
      expect(needsAndroidUpdate('2.1.19', good.minimum), isFalse);
      for (final url in [
        listings[store == 'govin' ? 'phonepe' : 'govin'],
        '${listings[store]}.apk',
        'https://apps.gov.in.evil.invalid/example',
      ]) {
        expect(
          StorePolicy.parse(store, policy(store)..['listing_url'] = url),
          isNull,
        );
      }
      expect(
        StorePolicy.parse(store, policy(store)..['minimum_version'] = '2.1.20'),
        isNull,
      );
    });
    testWidgets(
      '$store mandatory notice cannot be dismissed or open a different channel',
      (tester) async {
        var taps = 0;
        await tester.pumpWidget(
          MaterialApp(
            home: RequiredUpdateNotice(
              channel: store,
              minimum: '2.1.19',
              onUpdate: () => taps++,
              onClose: () {},
            ),
          ),
        );
        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('direct-update')), findsNothing);
        await tester.tap(find.byKey(Key('$store-update')));
        expect(taps, 1);
        expect(find.text('Update required'), findsOneWidget);
      },
    );
  }
  testWidgets(
    'compiled $distributionChannel gate isolates cached requirements and preferences',
    (tester) async {
      PackageInfo.setMockInitialValues(
        appName: 'test',
        packageName: 'com.noidabus.noida_bus_tracker',
        version: '2.1.18',
        buildNumber: '38',
        buildSignature: '',
      );
      SharedPreferences.setMockInitialValues({
        'android_required_minimum_2.1.18': '2.1.19',
        'favs': <String>['UP70PT6855'],
        'nearby_alert_vibration': false,
        'theme_dark': true,
      });
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        const MethodChannel('noidabus/fleet'),
        (_) async => null,
      );
      config.value = MobileConfig.offline();
      await tester.pumpWidget(
        const MaterialApp(home: AndroidUpdateGate(child: Text('Ready'))),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('Ready'),
        storeDistribution ? findsOneWidget : findsNothing,
      );
      if (storeDistribution) {
        final data = jsonDecode(template);
        data['stores'][distributionChannel] = policy(distributionChannel);
        config.value = MobileConfig.parse(jsonEncode(data));
        await tester.pumpAndSettle();
        expect(find.byKey(Key('$distributionChannel-update')), findsOneWidget);
        data['stores'][distributionChannel] = null;
        data['revision']++;
        config.value = MobileConfig.parse(jsonEncode(data));
        await tester.pumpAndSettle();
        expect(find.text('Ready'), findsOneWidget);
      } else {
        expect(find.byKey(const Key('direct-update')), findsOneWidget);
      }
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getStringList('favs'), ['UP70PT6855']);
      expect(prefs.getBool('nearby_alert_vibration'), isFalse);
      expect(prefs.getBool('theme_dark'), isTrue);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
