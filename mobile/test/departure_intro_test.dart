import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/departure_intro.dart';

Widget opening({bool reduced = false}) => MaterialApp(home: MediaQuery(
  data: MediaQueryData(disableAnimations: reduced),
  child: const DepartureIntro(child: Scaffold(body: Text('Nearby buses'))),
));

void main() {
  testWidgets('assembly hands off to the dashboard once', (tester) async {
    await tester.pumpWidget(opening());
    expect(find.text('Nearby buses'), findsNothing);
    await tester.pump(const Duration(milliseconds: 800));
    expect(find.text('Noida Bus Tracker'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 1600));
    expect(find.text('Nearby buses'), findsOneWidget);
    await tester.pumpAndSettle();
    expect(find.text('Noida Bus Tracker'), findsNothing);
    expect(tester.takeException(), isNull);
  });
  testWidgets('reduced motion opens the dashboard immediately', (tester) async {
    await tester.pumpWidget(opening(reduced: true));
    expect(find.text('Nearby buses'), findsOneWidget);
    expect(find.text('Noida Bus Tracker'), findsNothing);
  });
}
