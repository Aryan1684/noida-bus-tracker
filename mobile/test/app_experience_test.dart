import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/app_experience.dart';
void main(){
  Map<String,dynamic> event()=>{'id':'holi-test','title':'Holi','greeting':'Happy Holi','description':'Colours','effect':'confetti','color':'#AABBCC','accent':'#FFE2A1','start':'2027-03-01T00:00:00+05:30','end':'2027-03-03T00:00:00+05:30','sleep_title':'Rest','sleep_message':'Nearby remains available'};
  test('timezone boundaries and safe event parser',(){
    final e=SeasonalEvent.parse(event())!;
    expect(e.active(DateTime.parse('2027-02-28T18:29:59Z')),false);
    expect(e.active(DateTime.parse('2027-02-28T18:30:00Z')),true);
    expect(e.active(DateTime.parse('2027-03-02T18:30:00Z')),false);
    expect(SeasonalEvent.parse({...event(),'start':'2027-03-01T00:00:00'}),isNull);
    expect(SeasonalEvent.parse({...event(),'effect':'javascript'}),isNull);
  });
  test('slots disabled by default and restrict links',(){
    final cfg=AppExperience.parse(jsonEncode({'schema':1,'events':[event()],'slots':[{'id':'support','enabled':false,'kind':'support','title':'Support','body':'Help','path':'support.html'},{'id':'bad','enabled':true,'kind':'sponsor','title':'Sponsor','body':'Ad','path':'https://evil.example'},{'id':'news','enabled':true,'kind':'announcement','title':'News','body':'New','path':'community.html'}]}));
    expect(cfg.slots.length,1);expect(cfg.slots.first.id,'news');
    expect(()=>AppExperience.parse('{"schema":9,"events":[],"slots":[]}'),throwsFormatException);
  });
  testWidgets('seasonal banner fits compact width and unified toggle', (tester) async{
    var toggled=false;
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:Align(alignment:Alignment.topLeft,child:SizedBox(width:300,child:SeasonalBanner(event:SeasonalEvent.parse(event())!,enabled:false,onToggle:()=>toggled=true))))));
    await tester.tap(find.text('Festive effects OFF'));await tester.pump();
    expect(toggled,true);expect(tester.takeException(),isNull);
  });
  testWidgets('viewport effects do not intercept existing controls', (tester) async {
    var taps=0;
    final holiday=SeasonalEvent.parse(event())!;
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:SeasonalViewport(event:holiday,enabled:true,child:Center(child:FilledButton(onPressed:()=>taps++,child:const Text('Use current location')))))));
    await tester.pump(const Duration(milliseconds:100));
    await tester.tap(find.text('Use current location'));
    expect(taps,1);
    expect(tester.takeException(),isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
