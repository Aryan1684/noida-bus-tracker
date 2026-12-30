import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/fleet_entry.dart';

void main() {
  for (final state in [
    'sleep',
    'hindi',
    'maintenance',
    'offline',
    'invalid',
    'awake',
  ]) {
    testWidgets('Fleet tap $state', (t) async {
      t.view.physicalSize = const Size(320, 640);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      var opened = 0;
      await t.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (c) => TextButton(
                onPressed: () => enterFleet(
                  c,
                  hindi: state == 'hindi',
                  check: () async {
                    if (state == 'offline') throw Exception();
                    if (state == 'invalid') return '{}';
                    return jsonEncode({
                      'enabled': state != 'awake',
                      'kind': state == 'hindi' ? 'sleep' : state,
                      'expires_at':
                          DateTime.now().millisecondsSinceEpoch + 3600000,
                    });
                  },
                  open: () async {
                    opened++;
                  },
                ),
                child: const Text('Fleet'),
              ),
            ),
          ),
        ),
      );
      await t.tap(find.text('Fleet'));
      await t.pumpAndSettle();
      expect(opened, state == 'awake' ? 1 : 0);
      if (state != 'awake') {
        expect(find.byType(AlertDialog), findsOneWidget);
        expect(
          find.textContaining('IST'),
          state == 'sleep' || state == 'hindi' ? findsOneWidget : findsNothing,
        );
        await t.tap(find.byType(FilledButton));
        await t.pumpAndSettle();
        expect(opened, 0);
        expect(find.byType(AlertDialog), findsNothing);
      }
    });
  }
}
