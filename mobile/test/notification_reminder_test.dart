import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/notification_reminder.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets(
    'Android denial does not block tracking or prompt again next day',
    (t) async {
      SharedPreferences.setMockInitialValues({});
      final messenger = t.binding.defaultBinaryMessenger;
      const plugin = MethodChannel('flutter_foreground_task/methods');
      messenger.setMockMethodCallHandler(
        NotificationReminder.channel,
        (call) async => false,
      );
      messenger.setMockMethodCallHandler(plugin, (call) async => 1);
      addTearDown(() {
        messenger.setMockMethodCallHandler(NotificationReminder.channel, null);
        messenger.setMockMethodCallHandler(plugin, null);
      });
      final states = <String>[];
      var day = 1;
      await t.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (c) => TextButton(
                onPressed: () => NotificationReminder().check(
                  c,
                  false,
                  states.add,
                  now: DateTime.utc(2026, 1, day),
                ),
                child: const Text('Track'),
              ),
            ),
          ),
        ),
      );
      await t.tap(find.text('Track'));
      await t.pumpAndSettle();
      await t.tap(find.text('Allow notifications'));
      await t.pumpAndSettle();
      expect(states.last, 'denied');
      day = 2;
      await t.tap(find.text('Track'));
      await t.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('Track'), findsOneWidget);
    },
  );

  for (final hindi in [true, false]) {
    testWidgets(
      'Tracking stays available, reminder after two weeks, hindi=$hindi',
      (t) async {
        SharedPreferences.setMockInitialValues({});
        final messenger = t.binding.defaultBinaryMessenger;
        bool enabled = false;
        messenger.setMockMethodCallHandler(
          NotificationReminder.channel,
          (call) async => enabled,
        );
        addTearDown(
          () => messenger.setMockMethodCallHandler(
            NotificationReminder.channel,
            null,
          ),
        );
        final statuses = <String>[];
        final alerts = NotificationReminder();
        var day = 1;
        await t.pumpWidget(
          MaterialApp(
            home: Scaffold(
              body: Builder(
                builder: (c) => TextButton(
                  onPressed: () => alerts.check(
                    c,
                    hindi,
                    statuses.add,
                    now: DateTime.utc(2026, 1, day),
                  ),
                  child: const Text('Track'),
                ),
              ),
            ),
          ),
        );
        Future<void> launch() async {
          await t.tap(find.text('Track'));
          await t.pumpAndSettle();
        }

        await launch();
        await t.tap(find.text(hindi ? 'अभी नहीं' : 'Not now'));
        await t.pumpAndSettle();
        expect(statuses.last, 'later');
        day = 14;
        await launch();
        expect(find.byType(AlertDialog), findsNothing);
        day = 15;
        await launch();
        expect(find.byType(AlertDialog), findsOneWidget);
        await t.tapAt(const Offset(3, 3));
        await t.pumpAndSettle();
        enabled = true;
        day = 30;
        await launch();
        expect(statuses.last, 'allowed');
        expect(find.byType(AlertDialog), findsNothing);
        enabled = false;
        await launch();
        expect(statuses.last, 'revoked');
        expect(find.text('Track'), findsOneWidget);
      },
    );
  }
}
