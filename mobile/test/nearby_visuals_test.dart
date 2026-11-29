import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/nearby_visuals.dart';

void main() {
  testWidgets('board displays the last search and opens Fleet Map', (tester) async {
    var opens=0;
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:NearbyBoard(
      openFleet:()=>opens++, count:1,radius:5,checked:true))));
    await tester.pumpAndSettle();
    expect(find.text('1 bus within 5 km at last check'),findsOneWidget);
    await tester.tap(find.text('Electric Fleet Map'));
    expect(opens,1);
  });
}
