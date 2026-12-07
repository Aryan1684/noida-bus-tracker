import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/route_catalogue.dart';
import 'package:noida_bus_tracker/nearby_visuals.dart';

void main() {
  test('native catalogue matches Fleet Map paths, palette and served pins',(){
    final catalogue=RouteCatalogue.parse(File('../frontend/assets/noida-network.json').readAsStringSync());
    expect(catalogue.routes.map((r)=>r['id']).toSet(),
      {'R1','R2','R3','R4','R5','Expressway','N-R8','Via Vijay Nagar'});
    expect(catalogue.stops.length,48);
    expect(catalogue.stops.containsKey('Pari Chowk Gol Chakkar'),isTrue);
    expect(catalogue.stops.containsKey('Ek Murti Chowk — DOWN'),isTrue);
    expect(catalogue.stops.containsKey('Ek Murti Chowk — North approach'),isFalse);
    expect(catalogue.stops.containsKey('Dankaur'),isFalse);
    final r1=catalogue.routes.firstWhere((r)=>r['id']=='R1');
    expect(RouteCatalogue.color(r1),const Color(0xff7c3aed));
    final r2=catalogue.routes.firstWhere((r)=>r['id']=='R2');
    expect(RouteCatalogue.color(r2),const Color(0xfff97316));
    expect(r1['paths'].length,2);
    expect(r1['paths'][0].last,r1['paths'][1].first);
    expect(RouteCatalogue.busRoute({'route_path_id':'N-R03-PHASE2-OUT','route_id':'R1'}),'R3');
    expect(RouteCatalogue.busRoute({'route_path_id':'VIJAY-NAGAR-RETURN'}),'Via Vijay Nagar');
    expect(RouteCatalogue.busRoute({'route_id':'Y-R26'}),'N-R8');
  });
  testWidgets('dedicated Routes button opens route browser',(tester) async {
    var opens=0;
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:NearbyBoard(openFleet:(){},openRoutes:()=>opens++,count:0,radius:5,checked:false))));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Routes'));
    expect(opens,1);
  });
}
