import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/update_gate.dart';
void main(){
  testWidgets('required update has direct and disabled store channels',(tester) async{
    var clicked=false;
    await tester.pumpWidget(MaterialApp(home:RequiredUpdateNotice(minimum:'2.1.16',onUpdate:()=>clicked=true,onClose:(){})));
    expect(find.text('PhonePe Appstore · Coming soon'),findsOneWidget);
    expect(find.text('Play Store · Coming soon'),findsOneWidget);
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('phonepe-update'))).onPressed,isNull);
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('play-update'))).onPressed,isNull);
    await tester.tap(find.byKey(const Key('direct-update')));expect(clicked,true);
  });
}
