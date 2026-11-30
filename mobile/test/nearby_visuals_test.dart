import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/nearby_visuals.dart';

void main() {
  test('GPS age formats seconds, minutes, hours and days', () {
    expect(formatGpsAge(0), '0 sec ago');
    expect(formatGpsAge(59), '59 sec ago');
    expect(formatGpsAge(60), '1 min ago');
    expect(formatGpsAge(301), '5 min 1 sec ago');
    expect(formatGpsAge(3600), '1 hr ago');
    expect(formatGpsAge(3660), '1 hr 1 min ago');
    expect(formatGpsAge(86400), '1 day ago');
    expect(formatGpsAge(2845867), '32 days 22 hr ago');
    expect(parseGpsAge('59.8'), 59);
    expect(parseGpsAge(-1), isNull);
    expect(parseGpsAge('NaN'), isNull);
    expect(parseGpsAge(null), isNull);
  });
  test('GPS age color boundaries in both themes', () {
    for (final mode in Brightness.values) {
      expect(gpsAgeColor(0,mode), gpsAgeColor(59,mode));
      expect(gpsAgeColor(60,mode), gpsAgeColor(300,mode));
      expect(gpsAgeColor(301,mode), gpsAgeColor(86400,mode));
      expect(gpsAgeColor(59,mode), isNot(gpsAgeColor(60,mode)));
      expect(gpsAgeColor(300,mode), isNot(gpsAgeColor(301,mode)));
    }
  });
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
