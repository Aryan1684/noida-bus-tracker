import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/transit_loader.dart';
import 'package:noida_bus_tracker/speed_history_chart.dart';

void main() {
  testWidgets('branded loading uses no circular spinner and supports reduced motion', (tester) async {
    await tester.pumpWidget(const MaterialApp(home:MediaQuery(data:MediaQueryData(disableAnimations:true),child:Scaffold(body:TransitLoader(label:'Finding buses')))));
    await tester.pumpAndSettle();
    expect(find.text('Finding buses'),findsOneWidget);
    expect(find.byType(CircularProgressIndicator),findsNothing);
  });
  test('speed chart ignores duplicate, expired and invalid fixes', () {
    final now=DateTime.fromMillisecondsSinceEpoch(2000000);
    final fixes=recentSpeedFixes([{'time':1900,'speed':12},{'time':1900,'speed':15},{'time':1990,'speed':22},{'time':100,'speed':12},{'time':1950,'speed':-1}],now);
    expect(fixes.length,2);
    expect(fixes.first.dy,15);
  });
}
