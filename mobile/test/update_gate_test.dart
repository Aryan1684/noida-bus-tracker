import 'package:noida_bus_tracker/usage_gate.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/update_gate.dart';

void main() {
  for (final prior in <bool?>[null, false, true]) {
    testWidgets('usage notice before tracker, prior preference $prior', (tester) async {
      SharedPreferences.setMockInitialValues({
        if (prior != null) 'optional_app_analytics_v1': prior,
      });
      const app = MaterialApp(home: UsageGate(child: Text('Tracker ready')));
      await tester.pumpWidget(app);
      await tester.pumpAndSettle();
      expect(find.text('Tracker ready'), findsNothing);
      expect(find.text('No thanks'), findsNothing);
      await tester.ensureVisible(find.text('Agree and continue'));
      await tester.tap(find.text('Agree and continue'));
      await tester.pumpAndSettle();
      expect(find.text('Tracker ready'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(app);
      await tester.pumpAndSettle();
      expect(find.text('Tracker ready'), findsOneWidget);
    });
  }

  test('only installed versions below the minimum require an update', () {
    expect(needsAndroidUpdate('1.9.3','1.10.0'), isTrue);
    expect(needsAndroidUpdate('2.0.1','2.0.1'), isFalse);
    expect(needsAndroidUpdate('2.1.0','2.0.1'), isFalse);
  });
  testWidgets('back and download leave the required notice in place', (tester) async {
    var updates=0, closes=0;
    await tester.pumpWidget(MaterialApp(home:RequiredUpdateNotice(minimum:'2.1.0',
      onUpdate:()=>updates++, onClose:()=>closes++)));
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('direct-update')));
    expect(updates,1);
    expect(find.textContaining('2.1.0'),findsOneWidget);
    await tester.ensureVisible(find.text('Close app'));
    await tester.tap(find.text('Close app'));
    expect(closes,1);
  });
}
