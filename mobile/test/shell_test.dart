import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:noida_bus_tracker/main.dart';

void main() {
  testWidgets('offline shell loads map on demand and retains tabs', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 740);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});

    await tester.pumpWidget(
      MaterialApp(
        home: Home(
          dark: false,
          amoled: false,
          palette: 'Mint Transit',
          black: () {},
          language: () {},
          toggle: () async {},
          choose: (_) async {},
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.byType(FlutterMap), findsNothing);
    for (final tab in ['Nearby', 'Map', 'Saved', 'Trips']) {
      await tester.tap(
        find
            .descendant(
              of: find.byType(NavigationBar),
              matching: find.text(tab),
            )
            .first,
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(tester.takeException(), isNull);
    }
    expect(find.byType(FlutterMap), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 10));
  });
}
