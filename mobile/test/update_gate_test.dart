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
    await tester.tap(find.text('Update now'));
    expect(updates,1);
    expect(find.textContaining('2.1.0'),findsOneWidget);
    await tester.tap(find.text('Close app'));
    expect(closes,1);
  });
  testWidgets('required update handoff prevents repeat clicks and shows instructions', (tester) async {
    var updates=0;
    await tester.pumpWidget(MaterialApp(home:RequiredUpdateNotice(minimum:'2.1.0',
      pending:true,message:'Opening download…',onUpdate:()=>updates++,onClose:(){})));
    expect(find.text('Opening download…'),findsOneWidget);
    await tester.tap(find.text('Opening…'),warnIfMissed:false);
    expect(updates,0);
    await tester.pumpWidget(MaterialApp(home:RequiredUpdateNotice(minimum:'2.1.0',
      message:'Download opened in browser.',onUpdate:()=>updates++,onClose:(){})));
    await tester.tap(find.text('Update now'));
    expect(updates,1);
    expect(find.text('Download opened in browser.'),findsOneWidget);
  });
}
