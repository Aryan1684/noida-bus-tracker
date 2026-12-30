import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:noida_bus_tracker/main.dart';

void main() {
  testWidgets('classic nearby map and simple mode on 320px screen', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 740);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var dark=false;
    SharedPreferences.setMockInitialValues({'required_usage_notice_accepted_v1':true,'analytics_visitor_id':'existing-install'});

    await tester.pumpWidget(
      StatefulBuilder(builder:(ctx,redraw)=>MaterialApp(theme:dark?ThemeData.dark():ThemeData.light(),
        home: Home(
          dark: dark,
          amoled: false,
          palette: 'Mint Transit',
          black: () {},
          language: () {},
          toggle: () async {redraw(()=>dark=!dark);},
          choose: (_) async {},
        ),
      )),
    );
    await tester.pump(const Duration(milliseconds: 400));
    await tester.drag(find.byKey(const PageStorageKey('nearby')),const Offset(0,-210));
    await tester.pump(const Duration(milliseconds:500));
    expect(find.byType(FlutterMap), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('simpleMode')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('Use my location'), findsOneWidget);
    expect(find.byType(TextField),findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('planTrip')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds:300));
    expect(find.byKey(const ValueKey('mode-wipe')),findsNothing);
    expect(find.byKey(const ValueKey('coach-crossing')),findsNothing);
    expect(find.text('Find buses'), findsOneWidget);
    expect(find.text('Where are you going?'), findsNothing);
    expect(find.text('Choose stop'),findsNWidgets(2));
    expect(find.byType(NavigationBar), findsNothing);
    expect((await SharedPreferences.getInstance()).getBool('simple_mode'),true);
    await tester.tap(find.byKey(const ValueKey('normalMode')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.byType(NavigationBar),findsNothing);
    await tester.tap(find.byTooltip('Menu'));
    await tester.pumpAndSettle();
    final rows=['Routes & stops','Favourites','Travel cost','Dark mode','Settings'];
    for(final row in rows){
      expect(find.text(row),findsOneWidget);
      expect(tester.getTopLeft(find.text(row)).dx,tester.getTopLeft(find.text(rows.first)).dx);
    }
    await tester.tap(find.byKey(const ValueKey('darkSwitch')));
    await tester.pumpAndSettle();
    expect(dark,true);
    final prefs=await SharedPreferences.getInstance();
    expect(prefs.getBool('required_usage_notice_accepted_v1'),true);
    expect(prefs.getString('analytics_visitor_id'),'existing-install');
    expect(tester.takeException(),isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 10));
  });
}
