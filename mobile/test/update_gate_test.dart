import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/update_gate.dart';

void main() {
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
