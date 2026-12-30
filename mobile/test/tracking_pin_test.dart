import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/material.dart';
import 'package:noida_bus_tracker/journey.dart';
import 'package:noida_bus_tracker/nearby_card.dart';

void main(){
  test('lock preserves feed order, survives disappearance and refuses replacement',(){
    final p=TrackingPin();
    final a={'bus_id':'A'},b={'bus_id':'B','distance_km':1.4,'eta_minutes':6};
    final feed=[a,b];
    expect(p.start(b),isTrue);
    expect(p.start(b),isTrue);
    expect(p.start(a),isFalse);
    expect(p.ordered(feed).first,b);
    expect(feed.first,a);
    final lost=p.ordered([a]).first;
    expect(lost['bus_id'],'B');
    expect(live(lost),isFalse);
    expect(lost['distance_km'],isNull);
    expect(lost['eta_minutes'],isNull);
    final fresh={...b,'distance_km':.5};
    p.observe([a,fresh]);
    expect(p.ordered([a,fresh]).first,fresh);
    expect(p.ordered([fresh,a,fresh]).length,2);
    p.clear();
    expect(p.ordered(feed),[a,b]);
    expect(p.start(a),isTrue);
  });
  test('direction never invents a north heading',(){
    expect(validBearing({}),isNull);
    expect(validBearing({'gps_heading':-1}),isNull);
    expect(validBearing({'gps_heading':361}),isNull);
    expect(validBearing({'gps_heading':0}),0);
    expect(validBearing({'heading':85}),85);
  });
  testWidgets('body inert and only explicit actions fire', (t) async{
    int follow=0,save=0;
    await t.pumpWidget(MaterialApp(home:Scaffold(body:NearbyCard(
      bus:{'bus_id':'BUS123','distance_km':1.2},saved:false,following:false,
      follow:()=>follow++,save:()=>save++))));
    await t.tap(find.text('BUS123'));
    await t.pump();
    expect([follow,save],[0,0]);
    await t.tap(find.text('Track bus'));
    await t.tap(find.byTooltip('Save bus'));
    expect([follow,save],[1,1]);
    expect(t.takeException(),isNull);
  });
}
