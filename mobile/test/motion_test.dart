import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/journey.dart';
import 'package:noida_bus_tracker/nearby_card.dart';
import 'package:noida_bus_tracker/speed_history_chart.dart';
import 'package:noida_bus_tracker/transit_loader.dart';
import 'package:latlong2/latlong.dart';
void main(){
 test('filter drops isolated jumps without bridging GPS gaps',(){
   final raw=[for(final (i,v) in [12,12,105,12,12].indexed)Offset(i*60.0,v.toDouble()),const Offset(600,80)];
   expect(levelSpeeds(raw).map((q)=>q.dy),[12,12,12,12,12,80]);
   expect(raw[2].dy,105);
 });
 test('arrival error compares first prediction with later GPS time once',(){
   final a=ArrivalAudit();
   final path=[const LatLng(28,77),const LatLng(28,77.1)];
   final line=Line('R1',0,path,['A','B'],path);
   Arrival sample(int t,double km,int? eta)=>Arrival(line,{'bus_id':'B','gps_fix_time':t},km,0,eta,true);
   expect(a.observe([sample(1000,3,5)],1000),isEmpty);
   expect(a.observe([sample(1060,2,6)],1060),isEmpty);
   expect(a.observe([sample(1310,0,null)],1350),[10]);
   expect(a.observe([sample(1310,0,null)],1350),isEmpty);
 });
 testWidgets('normal card expands in place with numbers and track stays independent',(t)async{
   bool expanded=false;
   await t.pumpWidget(MaterialApp(home:Scaffold(body:SingleChildScrollView(child:SizedBox(width:288,child:StatefulBuilder(builder:(context,set)=>NearbyCard(
    bus:{'bus_id':'Demo','history_server_time':2000,'speed_history':[{'time':1900,'speed':20},{'time':1950,'speed':25}]},
    saved:false,following:false,save:(){},follow:(){},expanded:expanded,toggle:()=>set(()=>expanded=!expanded))))))));
   await t.tap(find.text('Demo'));await t.pumpAndSettle();
   expect(find.text('40'),findsOneWidget);
   expect(find.text('20'),findsOneWidget);
   await t.tap(find.text('Track bus'));await t.pumpAndSettle();
   expect(expanded,true);
   await t.tap(find.text('Demo'));await t.pumpAndSettle();
   expect(find.byType(SpeedHistoryChart),findsNothing);
 });
 testWidgets('switching pages mounts the destination immediately and leaves no overlay',(t)async{
   Widget page(int n)=>MaterialApp(home:BusTransition(page:n,child:Text('Page $n')));
   await t.pumpWidget(page(0));await t.pumpAndSettle();
   await t.pumpWidget(page(1));await t.pump(const Duration(milliseconds:200));
   expect(find.text('Page 1'),findsOneWidget);
   expect(find.byKey(const ValueKey('coach-crossing')),findsOneWidget);
   await t.pumpAndSettle();
   expect(find.byKey(const ValueKey('coach-crossing')),findsNothing);
 });
}
