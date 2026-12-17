import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/update_gate.dart';
void main(){
  testWidgets('required update has direct and disabled store channels',(tester) async{
    var clicked=false;
    await tester.pumpWidget(MaterialApp(home:RequiredUpdateNotice(minimum:'2.1.16',onUpdate:()=>clicked=true,onClose:(){})));
    expect(find.text('Coming Soon'),findsOneWidget);
    expect(find.text('PhonePe Appstore'),findsOneWidget);
    expect(find.text('Google Play Store'),findsOneWidget);
    expect(find.text('Direct Download'),findsOneWidget);
    expect(tester.getTopLeft(find.text('Coming Soon')).dy,lessThan(tester.getTopLeft(find.byKey(const Key('play-update'))).dy));
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('phonepe-update'))).onPressed,isNull);
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('play-update'))).onPressed,isNull);
    await tester.tap(find.byKey(const Key('direct-update')));expect(clicked,true);
  });
  testWidgets('configured store activates without enabling unavailable store',(tester) async{
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:UpdateStoreButtons(channels:UpdateChannels(play:Uri.parse('https://play.google.com/store/apps/details?id=com.noidabus.noida_bus_tracker'))))));
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('play-update'))).onPressed,isNotNull);
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('phonepe-update'))).onPressed,isNull);
    expect(find.text('Coming Soon'),findsOneWidget);
  });
}
