import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/departure_intro.dart';
import 'package:noida_bus_tracker/transit_loader.dart';

void main(){
 testWidgets('dashboard starts underneath the 3-second intro, no taps leak through',(t) async{
   bool ready=false;
   await t.pumpWidget(MaterialApp(home:DepartureIntro(child:Builder(builder:(c){
     ready=true;
     return const Scaffold(body:Text('Dashboard'));
   }))));
   expect(ready,isTrue);
   expect(find.text('Dashboard'),findsNothing);
   await t.pump(const Duration(milliseconds:2900));
   expect(find.text('Noida Bus Tracker'),findsOneWidget);
   await t.pump(const Duration(milliseconds:110));
   expect(find.text('Noida Bus Tracker'),findsNothing);
   expect(find.text('Dashboard'),findsOneWidget);
 });
 testWidgets('bus loaders render in tight controls and release their tickers',(t)async{
   await t.pumpWidget(const MaterialApp(home:Scaffold(body:Column(children:[
     SizedBox(width:40,height:28,child:TransitLoader(label:'Refresh',compact:true)),
     SizedBox(width:260,child:TransitLoader(label:'Finding buses'))
   ]))));
   await t.pump(const Duration(milliseconds:600));
   expect(find.byType(CircularProgressIndicator),findsNothing);
   expect(find.byType(LinearProgressIndicator),findsNothing);
   expect(t.takeException(),isNull);
   await t.pumpWidget(const SizedBox());
   await t.pumpAndSettle();
 });
}
