import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/update_gate.dart';
const highlights=RequiredNoticeContent(version:'2.1.16',message:'Updates',features:['Improved map']);
void main(){
  testWidgets('required update has direct and disabled store channels',(tester) async{
    var clicked=false;
    await tester.pumpWidget(MaterialApp(home:RequiredUpdateNotice(minimum:'2.1.16',channels:const UpdateChannels(requiredNotice:highlights),onUpdate:()=>clicked=true,onClose:(){})));
    expect(find.text('Coming Soon'),findsOneWidget);
    expect(find.text('PhonePe Appstore'),findsOneWidget);
    expect(find.text('Google Play Store'),findsOneWidget);
    expect(find.text('Update Now · Direct Download'),findsOneWidget);
    expect(find.text('MANDATORY UPDATE'),findsOneWidget);
    expect(find.text('Update to version 2.1.16 or later'),findsOneWidget);
    expect(find.text('What’s new in v2.1.16'),findsOneWidget);
    expect(tester.getTopLeft(find.text('Coming Soon')).dy,lessThan(tester.getTopLeft(find.byKey(const Key('play-update'))).dy));
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('phonepe-update'))).onPressed,isNull);
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('play-update'))).onPressed,isNull);
    await tester.ensureVisible(find.byKey(const Key('direct-update')));await tester.tap(find.byKey(const Key('direct-update')));expect(clicked,true);
  });
  test('required notice parsing is bounded',(){
    final parsed=RequiredNoticeContent.parse({'version':'2.1.17','message':'Please update','features':['New routes']});
    expect(parsed?.features,['New routes']);
    expect(RequiredNoticeContent.parse({'version':'invalid','message':'x','features':[]}),isNull);
    expect(RequiredNoticeContent.parse({'version':'2.1.17','message':'x','features':[123]}),isNull);
  });
  testWidgets('release highlights match the required version', (tester) async{
    await tester.pumpWidget(MaterialApp(home:RequiredUpdateNotice(minimum:'2.1.18',onUpdate:(){},onClose:(){},channels:const UpdateChannels(requiredNotice:highlights))));
    expect(find.text('What’s new in v2.1.16'),findsNothing);
    expect(find.text('Update to version 2.1.18 or later'),findsOneWidget);
  });
  testWidgets('configured store activates without enabling unavailable store',(tester) async{
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:UpdateStoreButtons(channels:UpdateChannels(play:Uri.parse('https://play.google.com/store/apps/details?id=com.noidabus.noida_bus_tracker'))))));
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('play-update'))).onPressed,isNotNull);
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('phonepe-update'))).onPressed,isNull);
    expect(find.text('Coming Soon'),findsOneWidget);
  });
}
