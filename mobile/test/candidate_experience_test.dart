import 'dart:io';
import 'package:latlong2/latlong.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:noida_bus_tracker/main.dart';
import 'package:noida_bus_tracker/usage_gate.dart';
import 'package:noida_bus_tracker/mobile_config.dart';
import 'package:noida_bus_tracker/verified.dart';
import 'package:noida_bus_tracker/commute.dart';
import 'package:noida_bus_tracker/journey.dart';

void main() {
  test(
    'per-person estimates follow route distance, including return trips',
    () {
      for (final (km, amount) in [(12, 20), (14, 30), (25, 50)]) {
        final path = [const LatLng(28, 77), LatLng(28 + km / 111, 77)];
        final line = Line('local', 0, path, ['A', 'B'], path);
        expect(estimatedFare(line, 'A', 'B'), amount);
        expect(estimatedFare(line, 'B', 'A'), isNull);
      }
      final lines = linesFrom(
        File('assets/noida-network.json').readAsStringSync(),
      );
      final express = lines.where((l) => l.id == 'Expressway');
      expect(express.length, 2);
      for (final l in express) {
        expect(estimatedFare(l, l.names.first, l.names.last), 30);
      }
    },
  );
  test('candidate catalog, failover and fares', () {
    config.value = MobileConfig.parse(
      File('../Backend/mobile-config.json').readAsStringSync(),
    );
    expect(vehicleType('UP70PT6855'), 'double');
    expect(vehicleType('UP16ST7206'), 'double');
    expect(vehicleType('UP21GT2145'), 'double');
    expect(vehicleType('UP70PT6268'), 'normal');
    expect(vehicleType('UP21GT2020'), 'unknown');
    expect(
      cfg.alternate(cfg.link('nearby', {'radius': '5'}))!.query,
      'radius=5',
    );
    final lines = linesFrom(
      File('assets/noida-network.json').readAsStringSync(),
    );
    final express = lines.firstWhere((l) => l.id == 'Expressway');
    final a = express.names.firstWhere((v) => v.contains('Botanical Garden'));
    final b = express.names.firstWhere((v) => v.contains('Pari Chowk'));
    expect(
      estimatedFare(
        express,
        express.serves(a, b) ? a : b,
        express.serves(a, b) ? b : a,
      ),
      30,
    );
    config.value = MobileConfig.offline();
  });
  testWidgets(
    'Hindi onboarding and remembered simple mode on a compact phone',
    (tester) async {
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      SharedPreferences.setMockInitialValues({'simple_mode': true});
      var hi = false;
      await tester.pumpWidget(
        StatefulBuilder(
          builder: (context, set) {
            void change() => set(() => hi = !hi);
            return MaterialApp(
              locale: Locale(hi ? 'hi' : 'en'),
              supportedLocales: const [Locale('en'), Locale('hi')],
              localizationsDelegates: GlobalMaterialLocalizations.delegates,
              home: UsageGate(
                language: change,
                child: Home(
                  dark: false,
                  amoled: false,
                  palette: 'Mint Transit',
                  black: () {},
                  language: change,
                  toggle: () async {},
                  choose: (_) async {},
                ),
              ),
            );
          },
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('हिन्दी'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('सहमत हूँ, आगे बढ़ें'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('सहमत हूँ, आगे बढ़ें'));
      for (int i = 0; i < 8; i++) {
        await tester.pump(const Duration(milliseconds: 250));
      }
      expect(find.text('सरल मोड'), findsOneWidget);
      expect(find.text('सफ़र की योजना'), findsOneWidget);
      expect(find.text('मेरी लोकेशन इस्तेमाल करें'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('English'));
      for (int i = 0; i < 4; i++) {
        await tester.pump(const Duration(milliseconds: 250));
      }
      expect(find.text('Simple Mode'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(seconds: 12));
    },
  );
}
